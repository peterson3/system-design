// Codificador GIF em JavaScript puro, sem dependências.
export const GIFEncoder = (() => {
  function lzwEncode(pixels, minCodeSize) {
    const clearCode = 1 << minCodeSize;
    const eofCode   = clearCode + 1;
    let codeSize = minCodeSize + 1;
    let maxCode  = 1 << codeSize;
    const out = []; let buf = 0, bits = 0;
    const emit = v => { buf |= v << bits; bits += codeSize; while (bits >= 8) { out.push(buf & 0xff); buf >>= 8; bits -= 8; } };
    const table = new Map();
    const init = () => { table.clear(); for (let i=0;i<clearCode;i++) table.set(i+'',i); codeSize=minCodeSize+1; maxCode=1<<codeSize; };
    let next = eofCode+1; init(); emit(clearCode);
    let pre = pixels[0]+'';
    for (let i=1;i<pixels.length;i++) {
      const k = pixels[i]+'', pk = pre+','+k;
      if (table.has(pk)) { pre=pk; }
      else {
        emit(table.get(pre));
        if (next < 4096) { table.set(pk, next++); if (next>maxCode && codeSize<12){codeSize++;maxCode<<=1;} }
        else { emit(clearCode); init(); next=eofCode+1; }
        pre=k;
      }
    }
    emit(table.get(pre)); emit(eofCode);
    if (bits>0) out.push(buf&0xff);
    return out;
  }

  function quantize(imageData, nColors) {
    const d=imageData.data, step=Math.max(1,Math.floor(d.length/4/6000));
    const map=new Map();
    for (let i=0;i<d.length;i+=4*step) {
      const k=((d[i]>>3)<<10)|((d[i+1]>>3)<<5)|(d[i+2]>>3);
      map.set(k,(map.get(k)||0)+1);
    }
    const pal=[...map.entries()].sort((a,b)=>b[1]-a[1]).slice(0,nColors)
      .map(([k])=>[((k>>10)&31)<<3,((k>>5)&31)<<3,(k&31)<<3]);
    while(pal.length<nColors) pal.push([0,0,0]);
    return pal;
  }

  function mapPixels(imageData, pal) {
    const d=imageData.data, cache=new Map(), out=new Uint8Array(d.length/4);
    for (let i=0;i<out.length;i++) {
      const r=d[i*4],g=d[i*4+1],b=d[i*4+2];
      const key=(r>>2)<<16|(g>>2)<<8|(b>>2);
      if (cache.has(key)){out[i]=cache.get(key);continue;}
      let best=0,bd=Infinity;
      for (let j=0;j<pal.length;j++){const[pr,pg,pb]=pal[j];const dist=(r-pr)**2+(g-pg)**2+(b-pb)**2;if(dist<bd){bd=dist;best=j;}}
      cache.set(key,best); out[i]=best;
    }
    return out;
  }

  function encode(frames, delays, w, h, pal) {
    const w16=v=>[v&0xff,(v>>8)&0xff];
    const s2b=s=>[...s].map(c=>c.charCodeAt(0));
    const out=[];
    out.push(...s2b('GIF89a'),...w16(w),...w16(h),0xf7,0,0,...pal.flat());
    out.push(0x21,0xff,0x0b,...s2b('NETSCAPE2.0'),3,1,0,0,0);
    for(let f=0;f<frames.length;f++){
      const dc=Math.max(2,Math.round(delays[f]/10));
      out.push(0x21,0xf9,4,0,...w16(dc),0,0);
      out.push(0x2c,...w16(0),...w16(0),...w16(w),...w16(h),0);
      const lzw=lzwEncode(Array.from(frames[f]),8);
      out.push(8);
      for(let i=0;i<lzw.length;i+=255){const c=lzw.slice(i,i+255);out.push(c.length,...c);}
      out.push(0);
    }
    out.push(0x3b);
    return new Uint8Array(out);
  }

  return { quantize, mapPixels, encode };
})();
