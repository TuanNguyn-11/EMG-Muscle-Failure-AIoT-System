#pragma once
#include <stdint.h>
#include <stddef.h>
namespace emg {
constexpr size_t HEADER_BYTES=40, MAX_SAMPLES=500, MAX_PACKET=1044;
struct Header {
  uint8_t flags=0;
  uint32_t fs=20000, first=0;
  uint64_t readUs=0; // Task read time, NOT a sample aperture timestamp.
  uint32_t fsMilliHz=0, overflow=0;
  uint16_t gpio=4;
  uint8_t bits=12, atten=12;
  uint32_t session=0;
};
inline void put16(uint8_t *p,uint16_t v){p[0]=v;p[1]=v>>8;}
inline void put32(uint8_t *p,uint32_t v){for(int i=0;i<4;++i)p[i]=v>>(8*i);}
inline void put64(uint8_t *p,uint64_t v){for(int i=0;i<8;++i)p[i]=v>>(8*i);}
inline uint32_t get32(const uint8_t *p){return uint32_t(p[0])|(uint32_t(p[1])<<8)|(uint32_t(p[2])<<16)|(uint32_t(p[3])<<24);}
inline uint32_t crc32(const uint8_t *p,size_t n){
  uint32_t c=0xffffffffu;
  while(n--){c^=*p++;for(int b=0;b<8;++b)c=(c>>1)^((c&1)?0xedb88320u:0u);}
  return c^0xffffffffu;
}
inline size_t encode(uint8_t *out,const Header &h,const uint16_t *x,uint16_t n){
  if(n>MAX_SAMPLES || (n && !x))return 0;
  out[0]='M';out[1]='W';out[2]='V';out[3]='2';out[4]=1;out[5]=h.flags;
  put16(out+6,n);put32(out+8,h.fs);put32(out+12,h.first);put64(out+16,h.readUs);
  put32(out+24,h.fsMilliHz);put32(out+28,h.overflow);put16(out+32,h.gpio);
  out[34]=h.bits;out[35]=h.atten;put32(out+36,h.session);
  for(uint16_t i=0;i<n;++i)put16(out+HEADER_BYTES+2*i,x[i]);
  size_t len=HEADER_BYTES+2*n;put32(out+len,crc32(out,len));return len+4;
}
}
