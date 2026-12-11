/* Reuse Home's existing sign-in dialog. No credentials or user data are stored here. */
(() => {
  'use strict';
  const dialog=document.getElementById('homeAuthDialog');
  const trigger=document.getElementById('homeSignInButton');
  if(!dialog || !trigger)return;
  const key='liftally.web.authReturn.v1';
  const destinations={account:'/account','plan-week':'/plan-week','wot-planner':'/wot-planner?resume=create-link','admin-wot':'/admin-wot'};
  const params=new URLSearchParams(location.search);
  const requested=params.get('sign-in')==='1';
  let destination=null;
  const named=user=>Boolean(user && !user.isAnonymous && user.uid);
  const current=()=>window.liftallyBackend?.getCurrentUser?.() || null;
  function clearIntent(){
    destination=null;
    try{sessionStorage.removeItem(key);}catch(_){/* Return context is optional. */}
    const url=new URL(location.href);url.searchParams.delete('sign-in');url.searchParams.delete('returnTo');
    history.replaceState(null,'',url.pathname+url.search+url.hash);
  }
  if(requested){
    // Destination is an allow-listed tool name, never an arbitrary return URL.
    destination=Object.hasOwn(destinations,params.get('returnTo')) ? params.get('returnTo') : null;
    try{
      sessionStorage.removeItem(key);
      if(destination)sessionStorage.setItem(key,JSON.stringify({destination,createdAt:Date.now()}));
    }catch(_){/* Email/popup sign-in can still return using the current URL. */}
  }else{
    // Google redirect sign-in may reload Home before the auth state is restored.
    try{
      const saved=JSON.parse(sessionStorage.getItem(key)||'null');
      if(saved && Object.hasOwn(destinations,saved.destination) && Number.isFinite(saved.createdAt) && Date.now()-saved.createdAt>=0 && Date.now()-saved.createdAt<30*60*1000)destination=saved.destination;
      else sessionStorage.removeItem(key);
    }catch(_){/* Ignore malformed or unavailable return context. */}
  }
  function finish(user){
    if(!destination || !named(user))return false;
    const target=destinations[destination];clearIntent();location.replace(target);return true;
  }
  function open(){
    if(finish(current()))return;
    if((requested || destination) && !dialog.open)trigger.click();
  }
  window.addEventListener('liftally-auth-change',event=>finish(event.detail?.user || null));
  window.addEventListener('liftally-backend-ready',()=>finish(current()));
  window.addEventListener('liftally-backend-error',()=>{
    if(!dialog.open)return;
    const status=document.getElementById('homeAuthStatus');
    if(status)status.textContent='Account service is unavailable.';
  });
  dialog.addEventListener('close',()=>{
    if(finish(current()))return;
    const target=destination ? destinations[destination].split('?')[0] : null;
    clearIntent();
    if(target)location.replace(target);
  });
  open();
})();
