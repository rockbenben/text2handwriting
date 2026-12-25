import{a as e,i as t,r as n}from"./index-D81qHsmt.js";var r=`
self.onmessage = async (event) => {
  const { pageIndex, bitmap, mimeType, quality } = event.data;
  try {
    if (!self._canvas || self._canvas.width !== bitmap.width || self._canvas.height !== bitmap.height) {
      self._canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      self._ctx = self._canvas.getContext('2d');
    }
    self._ctx.clearRect(0, 0, bitmap.width, bitmap.height);
    self._ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await self._canvas.convertToBlob({ type: mimeType, quality });
    const buffer = await blob.arrayBuffer();
    self.postMessage({ type: 'done', pageIndex, buffer }, [buffer]);
  } catch (err) {
    self.postMessage({ type: 'error', pageIndex, message: String(err) });
  }
};
`;function i(){return new Promise(e=>{if(typeof document>`u`||document.hidden){setTimeout(e,0);return}let t=window.requestAnimationFrame(()=>{window.clearTimeout(n),window.setTimeout(e,0)}),n=window.setTimeout(()=>{window.cancelAnimationFrame(t),e()},100)})}async function a(e,t,n,r){let i=await new Promise((i,a)=>{e.toBlob(e=>{e?i(e):a(Error(`toBlob returned null for page ${r}`))},t,n)});return new Uint8Array(await i.arrayBuffer())}function o(t){let{paper:n,scale:r,customImage:i}=t,a=Math.round(n.width*r),o=Math.round(n.height*r),s=document.createElement(`canvas`);s.width=a,s.height=o;let c=s.getContext(`2d`);return c?(c.scale(r,r),e(c,n,i),s):null}function s(e,r,i,a){let{paper:o,handwriting:s,scale:c,customImage:l,doodles:u}=i;t(e,r,o,s,c,l,a);let d=u[r.pageIndex];if(d&&d.length>0){let t=e.getContext(`2d`);t&&(t.save(),t.scale(c,c),n(t,d),t.restore())}}async function c(e,t,n,r,c){let l=o(t),u=document.createElement(`canvas`),d=Array(e.length);for(let o=0;o<e.length;o++)s(u,e[o],t,l),d[o]=await a(u,n,r,o+1),c&&(c(o+1,e.length),e.length>1&&await i());return d}async function l(e,t,n,i,a){if(!(e.length>=2&&typeof Worker<`u`&&typeof OffscreenCanvas<`u`&&typeof createImageBitmap==`function`&&typeof URL<`u`&&typeof URL.createObjectURL==`function`))return c(e,t,n,i,a);let l=Math.min(e.length,Math.max(2,Math.min(4,typeof navigator<`u`&&navigator.hardwareConcurrency||4))),u=null,d=[];try{u=URL.createObjectURL(new Blob([r],{type:`application/javascript`}));for(let e=0;e<l;e++)d.push(new Worker(u));let c=o(t),f=document.createElement(`canvas`),p=Array(e.length),m=0,h=[],g=[...d],_=[],v=()=>{let e=g.pop();return e?Promise.resolve(e):new Promise(e=>_.push(e))},y=e=>{let t=_.shift();t?t(e):g.push(e)};for(let r=0;r<e.length;r++){let o=await v();s(f,e[r],t,c);let l=await createImageBitmap(f),u=new Promise((t,s)=>{let c=n=>{o.removeEventListener(`message`,c),o.removeEventListener(`error`,u),y(o);let i=n.data;i?.type===`done`?(p[i.pageIndex]=new Uint8Array(i.buffer),m++,a?.(m,e.length),t()):s(Error(i?.message||`Worker encode failed for page ${r+1}`))},u=e=>{o.removeEventListener(`message`,c),o.removeEventListener(`error`,u),y(o),s(Error(e.message||`Encoder worker error`))};o.addEventListener(`message`,c),o.addEventListener(`error`,u),o.postMessage({pageIndex:r,bitmap:l,mimeType:n,quality:i},[l])});h.push(u)}return await Promise.all(h),p}catch(r){return console.warn(`Parallel worker encoding unavailable, falling back to serial 2D export:`,r),c(e,t,n,i,a)}finally{for(let e of d)e.terminate();u&&URL.revokeObjectURL(u)}}export{l as renderPagesToEncodedBuffers};