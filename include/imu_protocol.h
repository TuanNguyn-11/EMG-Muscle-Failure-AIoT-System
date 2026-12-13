#pragma once
#include "emg_protocol.h"
#include <string.h>
namespace imu {
constexpr size_t PACKET_BYTES=72;
// Flags: READY=1 VALID=2 I2C_ERROR=4 FIFO_RESET=8 STALE=16 STATE_LOST=32 BAD_Q=64.
struct Sample {
 uint8_t sensor=0; uint16_t flags=0;
 uint32_t session=0,seq=0,epoch=0;
 uint64_t readUs=0,originUs=0;
 uint32_t discarded=0;
 float q[4]={1,0,0,0}; int16_t accel[3]={0,0,0},gyro[3]={0,0,0};
};
inline size_t encode(uint8_t *out,const Sample &s){
 memcpy(out,"IMV1",4);out[4]=1;out[5]=s.sensor;emg::put16(out+6,s.flags);
 emg::put32(out+8,s.session);emg::put32(out+12,s.seq);emg::put32(out+16,s.epoch);
 emg::put64(out+20,s.readUs);emg::put64(out+28,s.originUs);emg::put32(out+36,s.discarded);
 for(int j=0;j<4;j++){uint32_t bits;memcpy(&bits,&s.q[j],4);emg::put32(out+40+4*j,bits);}
 for(int j=0;j<3;j++){emg::put16(out+56+2*j,(uint16_t)s.accel[j]);emg::put16(out+62+2*j,(uint16_t)s.gyro[j]);}
 emg::put32(out+68,emg::crc32(out,68));return PACKET_BYTES;
}
}
