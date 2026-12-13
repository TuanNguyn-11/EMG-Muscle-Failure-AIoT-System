/* MyoWare 2 RAW -> ESP32-S3 ADC1 continuous DMA -> binary Serial.
 * Arduino-ESP32 3.x (ESP-IDF 5.x). See README_VI.md before connecting electrodes.
 * S starts a NEW session; X stops. No analogRead() while DMA is active.
 * MyoWare powered at 3.3 V; RAW -> GPIO4; GND common. Never feed 5 V to ADC.
 */
#include <Arduino.h>
#include "esp_adc/adc_continuous.h"
#include "esp_timer.h"
#include "esp_system.h"
#include "soc/soc_caps.h"
#include "driver/gpio.h"
#include "emg_protocol.h"
#include "imu_capture.h"
ImuCapture imus;
uint64_t acquisitionOriginUs=0;
#if !CONFIG_IDF_TARGET_ESP32S3
#error "Select an ESP32-S3 board (not classic ESP32)."
#endif

constexpr int RAW_GPIO=4;             // ESP32-S3: ADC1_CH3
constexpr int DEBUG_FRAME_GPIO=-1;    // Set 5 only if this GPIO is free on YOUR board.
constexpr uint32_t SAMPLE_RATE=20000;
constexpr uint32_t SERIAL_BAUD=921600; // UART needs this rate; native USB ignores baud.
constexpr uint32_t FRAME_SAMPLES=500;
constexpr uint32_t DMA_BYTES=FRAME_SAMPLES*SOC_ADC_DIGI_RESULT_BYTES;
static_assert(SAMPLE_RATE>=SOC_ADC_SAMPLE_FREQ_THRES_LOW &&
              SAMPLE_RATE<=SOC_ADC_SAMPLE_FREQ_THRES_HIGH,"ADC sample rate unsupported");
static_assert(FRAME_SAMPLES==emg::MAX_SAMPLES,"Protocol frame mismatch");

adc_continuous_handle_t adcHandle=nullptr;
adc_channel_t adcChannel;
bool running=false, imuOnly=false;
uint16_t samples[FRAME_SAMPLES];
uint32_t fillCount=0, sampleIndex=0, sessionId=0;
alignas(4) uint8_t dmaBuffer[DMA_BYTES];
uint8_t txBuffer[emg::MAX_PACKET];
portMUX_TYPE statsMux=portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t frameCount=0, overflows=0;
volatile int64_t firstFrameUs=0,lastFrameUs=0;
volatile bool debugLevel=false;

bool ARDUINO_ISR_ATTR onFrame(adc_continuous_handle_t,
    const adc_continuous_evt_data_t*,void*) {
  int64_t now=esp_timer_get_time();
  portENTER_CRITICAL_ISR(&statsMux);
  if(frameCount==0)firstFrameUs=now;
  lastFrameUs=now; ++frameCount;
  portEXIT_CRITICAL_ISR(&statsMux);
  if(DEBUG_FRAME_GPIO>=0){debugLevel=!debugLevel;gpio_set_level((gpio_num_t)DEBUG_FRAME_GPIO,debugLevel);}
  return false;
}
bool ARDUINO_ISR_ATTR onOverflow(adc_continuous_handle_t,
    const adc_continuous_evt_data_t*,void*) {
  portENTER_CRITICAL_ISR(&statsMux); ++overflows; portEXIT_CRITICAL_ISR(&statsMux);
  return false;
}
uint32_t overflowCount(){
  portENTER_CRITICAL(&statsMux);uint32_t n=overflows;portEXIT_CRITICAL(&statsMux);return n;
}
bool sendPacket(uint8_t flags,const uint16_t *data,uint16_t n){
  uint32_t frames,ov;int64_t t0,t1;
  portENTER_CRITICAL(&statsMux);
  frames=frameCount;ov=overflows;t0=firstFrameUs;t1=lastFrameUs;
  portEXIT_CRITICAL(&statsMux);
  emg::Header h;h.flags=flags;h.fs=SAMPLE_RATE;h.first=sampleIndex;
  h.readUs=esp_timer_get_time();h.overflow=ov;h.gpio=RAW_GPIO;h.session=sessionId;
  // Long-interval estimate from DMA completion interrupts; not per-sample jitter.
  if(frames>1 && t1-t0>=1000000)
    h.fsMilliHz=(uint32_t)((double)(frames-1)*FRAME_SAMPLES*1e9/(double)(t1-t0)+0.5);
  size_t len=emg::encode(txBuffer,h,data,n),sent=0;
  uint32_t begin=millis();
  while(sent<len){
    size_t w=Serial.write(txBuffer+sent,len-sent);sent+=w;
    if(millis()-begin>1000)return false;
    if(!w)delay(1);
  }
  return true;
}
void stopCapture(){
  if(adcHandle){
    if(running)adc_continuous_stop(adcHandle);
    adc_continuous_deinit(adcHandle);adcHandle=nullptr;
  }
  running=false;imuOnly=false;fillCount=0;
  imus.stop();
}
bool checked(esp_err_t e,const char *where){
  if(e==ESP_OK)return true;
  Serial.printf("#ERROR %s: %s\n",where,esp_err_to_name(e));return false;
}
void prepareImu(){
  stopCapture();sampleIndex=0;sessionId=esp_random();
  imus.prepare(); // No ADC data exists during blocking gyro calibration.
  imus.start(sessionId,esp_timer_get_time());
  imuOnly=true;
}
void startCapture(){
  if(!imuOnly)return;
  imuOnly=false;
  portENTER_CRITICAL(&statsMux);
  frameCount=0;overflows=0;firstFrameUs=0;lastFrameUs=0;
  portEXIT_CRITICAL(&statsMux);
  adc_unit_t unit;
  if(!checked(adc_continuous_io_to_channel(RAW_GPIO,&unit,&adcChannel),"pin"))return;
  if(unit!=ADC_UNIT_1){Serial.println("#ERROR use ADC1 GPIO");return;}
  adc_continuous_handle_cfg_t hc={};
  hc.max_store_buf_size=DMA_BYTES*16;hc.conv_frame_size=DMA_BYTES;
  if(!checked(adc_continuous_new_handle(&hc,&adcHandle),"new_handle"))return;
  adc_digi_pattern_config_t pattern={};
  pattern.atten=ADC_ATTEN_DB_12;pattern.channel=adcChannel;
  pattern.unit=ADC_UNIT_1;pattern.bit_width=SOC_ADC_DIGI_MAX_BITWIDTH;
  adc_continuous_config_t cfg={};
  cfg.sample_freq_hz=SAMPLE_RATE;cfg.conv_mode=ADC_CONV_SINGLE_UNIT_1;
  cfg.format=ADC_DIGI_OUTPUT_FORMAT_TYPE2;cfg.pattern_num=1;cfg.adc_pattern=&pattern;
  adc_continuous_evt_cbs_t cb={};cb.on_conv_done=onFrame;cb.on_pool_ovf=onOverflow;
  if(!checked(adc_continuous_config(adcHandle,&cfg),"config") ||
     !checked(adc_continuous_register_event_callbacks(adcHandle,&cb,nullptr),"callbacks")){
    stopCapture();return;
  }
  acquisitionOriginUs=esp_timer_get_time();
  if(!checked(adc_continuous_start(adcHandle),"start")){stopCapture();return;}
  Serial.print("#EMG_STARTED\n");
  running=true;
  imus.start(sessionId,acquisitionOriginUs);
}
void fault(uint8_t flags){
  // Stop BEFORE serial transmission. Never continue across an unknown ADC gap.
  if(running){adc_continuous_stop(adcHandle);running=false;}
  sendPacket(flags,nullptr,0);stopCapture();
}
void setup(){
  Serial.begin(SERIAL_BAUD);
  imus.begin();
  if(DEBUG_FRAME_GPIO>=0){pinMode(DEBUG_FRAME_GPIO,OUTPUT);digitalWrite(DEBUG_FRAME_GPIO,LOW);}
  // Do not wait forever for native USB. Python sends S after opening the port.
  delay(300);
  Serial.println("#MyoWareRawS3 ready; S=start X=stop; binary protocols MWV2 + IMV1; KEEP STILL during MPU init");
}
void loop(){
  while(Serial.available()){
    char c=(char)Serial.read();
    if(c=='I')prepareImu();
    else if(c=='E' && imuOnly)startCapture();
    else if(c=='S'){prepareImu();startCapture();}
    else if(c=='X')stopCapture();
  }
  if(imuOnly){if(!imus.poll())stopCapture();delay(1);return;}
  if(!running){delay(2);return;}
  if(overflowCount()){fault(1);return;}
  if(!imus.poll()){fault(8);return;}
  uint32_t bytes=0;
  esp_err_t e=adc_continuous_read(adcHandle,dmaBuffer,sizeof(dmaBuffer),&bytes,1);
  if(e==ESP_ERR_TIMEOUT)return;
  if(e!=ESP_OK || bytes%SOC_ADC_DIGI_RESULT_BYTES){fault(2);return;}
  if(overflowCount()){fault(1);return;}
  for(uint32_t i=0;i<bytes;i+=SOC_ADC_DIGI_RESULT_BYTES){
    const adc_digi_output_data_t *v=(const adc_digi_output_data_t*)&dmaBuffer[i];
    if(v->type2.unit!=ADC_UNIT_1 || v->type2.channel!=adcChannel || v->type2.data>4095){fault(4);return;}
    samples[fillCount++]=v->type2.data;
    if(fillCount==FRAME_SAMPLES){
      if(!sendPacket(0,samples,FRAME_SAMPLES)){stopCapture();return;}
      sampleIndex+=FRAME_SAMPLES;fillCount=0;
    }
  }
}
