/* Device actions for an already verified WOT share URL. Never creates a link. */
(()=>{
 const valid=url=>{const value=new URL(url);if(value.origin!=='https://liftally.app'||!/^\/wot\/weekly-plan\/[A-Za-z0-9_-]{32}$/.test(value.pathname)||value.search||value.hash||value.username||value.password)throw Error('A verified Liftally plan link is required.');return value.href;};
 window.LiftallyPlanSharing=Object.freeze({
  supportsNativeShare:()=>window.isSecureContext===true&&typeof navigator.share==='function',
  copy(url){const value=valid(url);if(!navigator.clipboard?.writeText)return Promise.reject(Error('Clipboard unavailable'));return navigator.clipboard.writeText(value);},
  share(url,title){const value=valid(url);if(window.isSecureContext!==true||typeof navigator.share!=='function')return Promise.reject(Error('Device sharing is unavailable'));return navigator.share({title:String(title||'Liftally plan'),url:value});}
 });
})();
