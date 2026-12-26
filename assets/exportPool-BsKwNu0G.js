import{a as e,i as t,r as n}from"./index-CeiAxSiC.js";var r=`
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
`;function i(){return new Promise(e=>{if(typeof document>`u`||document.hidden){setTimeout(e,0);return}let t=window.requestAnimationFrame(()=>{window.clearTimeout(n),window.setTimeout(e,0)}),n=window.setTimeout(()=>{window.cancelAnimationFrame(t),e()},100)})}async function a(e,t,n,r){let i=await new Promise((i,a)=>{e.toBlob(e=>{e?i(e):a(Error(`toBlob returned null for page ${r}`))},t,n)});return new Uint8Array(await i.arrayBuffer())}function o(t){let{paper:n,scale:r,customImage:i}=t,a=Math.round(n.width*r),o=Math.round(n.height*r),s=document.createElement(`canvas`);s.width=a,s.height=o;let c=s.getContext(`2d`);return c?(c.scale(r,r),e(c,n,i),s):null}function s(e,r,i,a){let{paper:o,handwriting:s,scale:c,customImage:l,doodles:u}=i;t(e,r,o,s,c,l,a);let d=u[r.pageIndex];if(d&&d.length>0){let t=e.getContext(`2d`);t&&(t.save(),t.scale(c,c),n(t,d),t.restore())}}async function c(e,t,n,r,c){let l=o(t),u=document.createElement(`canvas`),d=Array(e.length);for(let o=0;o<e.length;o++)s(u,e[o],t,l),d[o]=await a(u,n,r,o+1),c&&(c(o+1,e.length),e.length>1&&await i());return d}async function l(e,t,n,a,l){if(!(e.length>=2&&typeof Worker<`u`&&typeof OffscreenCanvas<`u`&&typeof createImageBitmap==`function`&&typeof URL<`u`&&typeof URL.createObjectURL==`function`))return c(e,t,n,a,l);let u=Math.min(e.length,Math.max(2,Math.min(4,typeof navigator<`u`&&navigator.hardwareConcurrency||4))),d=null,f=[],p=new Map,m=0,h=0,g=!1;try{d=URL.createObjectURL(new Blob([r],{type:`application/javascript`}));let c=o(t),_=document.createElement(`canvas`),v=Array(e.length),y=r=>new Promise((o,u)=>{let d=e=>{g=!0,u(e)};r.onerror=e=>d(Error(e.message||`Encoder worker error`)),r.onmessageerror=()=>d(Error(`Unreadable encoder response`));let f=async()=>{if(g||h>=e.length){o();return}let u=h++;s(_,e[u],t,c);let y=await createImageBitmap(_);if(g)y.close();else{p.set(r,setTimeout(()=>d(Error(`Encoder timed out`)),3e4)),r.onmessage=({data:t})=>{clearTimeout(p.get(r)),p.delete(r),!g&&(t?.type!==`done`||t.pageIndex!==u||!(t.buffer instanceof ArrayBuffer)?d(Error(t?.message||`Invalid encoder response`)):(v[u]=new Uint8Array(t.buffer),m++,l?.(m,e.length),i().then(f).catch(d)))};try{r.postMessage({pageIndex:u,bitmap:y,mimeType:n,quality:a},[y])}catch(e){throw y.close(),e}}};f().catch(d)});for(let e=0;e<u;e++)f.push(new Worker(d));return await Promise.all(f.map(y)),v}catch(e){console.warn(`Parallel worker encoding unavailable, falling back to serial 2D export:`,e)}finally{g=!0;for(let e of p.values())clearTimeout(e);for(let e of f)e.terminate();d&&URL.revokeObjectURL(d)}return c(e,t,n,a,(e,t)=>{e>m&&l?.(e,t)})}export{l as renderPagesToEncodedBuffers};