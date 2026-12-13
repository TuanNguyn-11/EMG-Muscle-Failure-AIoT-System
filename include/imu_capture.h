#pragma once
#include <Wire.h>
#include "MPU6050_6Axis_MotionApps612.h"
#include "imu_protocol.h"
// Exactly the buses/addresses and DMP library used by the previous ARM project.
// Sole serial writer is Arduino loop. Never print from an ISR or background task.
class ImuCapture {
 TwoWire w0{0},w1{1}; MPU6050 m0{0x68,&w0},m1{0x69,&w1};
 struct Sensor {
  TwoWire *bus=nullptr;MPU6050 *mpu=nullptr;uint8_t addr=0;
  bool ready=false;uint32_t seq=0,epoch=0,discarded=0,lastValid=0;
  float previous[4]={1,0,0,0};
 } s[2];
 uint32_t lastPoll=0,session=0;uint64_t origin=0;
 bool read(Sensor &a,uint8_t reg,uint8_t *data,size_t n){
  a.bus->beginTransmission(a.addr);a.bus->write(reg);
  if(a.bus->endTransmission(false)!=0)return false;
  if(a.bus->requestFrom(a.addr,n,true)!=n){while(a.bus->available())a.bus->read();return false;}
  for(size_t k=0;k<n;k++)data[k]=a.bus->read();return true;
 }
 public:
 void begin(){
  w0.begin(41,42,400000);w1.begin(10,11,400000);w0.setTimeOut(5);w1.setTimeOut(5);
  s[0].bus=&w0;s[0].mpu=&m0;s[0].addr=0x68;
  s[1].bus=&w1;s[1].mpu=&m1;s[1].addr=0x69;
 }
 // Only before ADC starts: DMP loading and calibration may block for seconds.
 void prepare(){
  for(auto &a:s){
   a.ready=false;a.seq=0;a.discarded=0;a.lastValid=millis();++a.epoch;
   Serial.printf("# MPU %02X INIT_KEEP_STILL\n",a.addr);
   a.mpu->initialize();
   if(!a.mpu->testConnection()||a.mpu->dmpInitialize()!=0){Serial.printf("# MPU %02X INIT_FAILED\n",a.addr);continue;}
   a.mpu->setDMPEnabled(false);a.mpu->CalibrateGyro(6);Serial.println();
   a.ready=a.mpu->dmpGetFIFOPacketSize()==28;
   a.mpu->resetFIFO();
   for(int j=0;j<4;j++)a.previous[j]=(j==0)?1.f:0.f;
   Serial.printf("# MPU %02X %s\n",a.addr,a.ready?"READY":"BAD_PACKET_SIZE");
  }
 }
 void start(uint32_t sid,uint64_t t0){
  session=sid;origin=t0;lastPoll=millis();
  for(auto &a:s){a.seq=0;a.discarded=0;}
  for(auto &a:s)if(a.ready){a.mpu->resetFIFO();a.mpu->setDMPEnabled(true);a.lastValid=millis();}
 }
 void stop(){for(auto &a:s)if(a.ready){a.mpu->setDMPEnabled(false);a.mpu->resetFIFO();}}
 // Nominal 50 Hz per sensor; actual FIFO-read timestamps are sent, never fabricated.
 // DMP can generate faster: drain FIFO and retain latest, report discarded count.
 bool poll(){
  uint32_t now=millis();if(now-lastPoll<20)return true;lastPoll=now;
  for(uint8_t id=0;id<2;id++){
   auto &a=s[id];imu::Sample x;x.sensor=id;x.session=session;x.seq=a.seq++;
   x.epoch=a.epoch;x.originUs=origin;x.flags=a.ready?1:0;
   if(a.ready){
    uint8_t st[2],power=0,ctrl=0;
    bool ok=read(a,0x6B,&power,1)&&read(a,0x6A,&ctrl,1)&&read(a,0x72,st,2);
    if(!ok)x.flags|=4;
    else if((power&0x40)||(ctrl&0xc0)!=0xc0){x.flags|=32;a.ready=false;}
    else {
     uint16_t bytes=((uint16_t)st[0]<<8)|st[1];
     if(bytes>=1008){a.discarded+=bytes/28;a.mpu->resetFIFO();x.flags|=8;}
     else if(bytes>=28){
      uint8_t packet[28];uint16_t n=bytes/28;bool good=true;
      for(uint16_t k=0;k<n;k++)if(!read(a,0x74,packet,28)){good=false;break;}
      if(!good){a.mpu->resetFIFO();x.flags|=4|8;}
      else {
       a.discarded+=n-1;Quaternion q;a.mpu->dmpGetQuaternion(&q,packet);
       float v[4]={q.w,q.x,q.y,q.z},norm=0,dot=0;
       for(int j=0;j<4;j++){norm+=v[j]*v[j];dot+=v[j]*a.previous[j];}
       if(!isfinite(norm)||norm<.8f||norm>1.2f)x.flags|=64;
       else {
        float scale=(dot<0?-1.f:1.f)/sqrtf(norm);
        for(int j=0;j<4;j++)a.previous[j]=x.q[j]=v[j]*scale;
        a.mpu->dmpGetAccel(x.accel,packet);a.mpu->dmpGetGyro(x.gyro,packet);
        x.flags|=2;a.lastValid=now;
       }
      }
     }
    }
    if(now-a.lastValid>200)x.flags|=16;
   }
   x.readUs=esp_timer_get_time();x.discarded=a.discarded;
   uint8_t b[imu::PACKET_BYTES];imu::encode(b,x);
   if(Serial.write(b,sizeof b)!=sizeof b)return false;
  }
  return true;
 }
};
