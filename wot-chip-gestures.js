/* Hold-to-drag keeps a short tap and a scrolling gesture available on the same
   chip. Touch moves are cancelled only after a stationary hold has activated. */
(() => {
  'use strict';
  window.LiftallyChipGestures = Object.freeze({attach({root=document,findSource,onStart,onMove,onEnd,holdMs=450,slop=8}) {
    let gesture=null, suppressUntil=0;
    const point = (event,id) => ({x:event.clientX,y:event.clientY,id});
    function cancel() {
      if(!gesture)return;
      const current=gesture;gesture=null;clearTimeout(current.timer);
      if(current.active){suppressUntil=Date.now()+500;onEnd(current.point,true);}
    }
    function start(source,p,input) {
      if(gesture){cancel();return;}
      gesture={source,point:p,start:p,input,active:false,timer:0};
      const current=gesture;
      current.timer=setTimeout(()=>{
        if(gesture!==current||!source.isConnected){cancel();return;}
        current.active=true;
        // Capture only after the hold; a normal tap keeps its native focus/click.
        if(input==='pointer')source.setPointerCapture?.(p.id);
        onStart(source,current.point);
      },holdMs);
    }
    function move(event,p) {
      if(!gesture)return;
      gesture.point=p;
      if(!gesture.active){
        if(Math.hypot(p.x-gesture.start.x,p.y-gesture.start.y)>slop){
          suppressUntil=Date.now()+500;cancel();
        }
        return;
      }
      if(event.cancelable)event.preventDefault();
      onMove(p);
    }
    function finish(event,p,cancelled=false) {
      if(!gesture)return;
      const current=gesture;gesture=null;clearTimeout(current.timer);
      if(!current.active)return; // The native click handles a short tap.
      if(event.cancelable)event.preventDefault();
      suppressUntil=Date.now()+500;
      onEnd(p,cancelled);
    }
    const handlers={
      pointerdown(event){
        if(event.pointerType==='touch'||event.button!==0||event.isPrimary===false)return;
        const source=findSource(event.target);if(source)start(source,point(event,event.pointerId),'pointer');
      },
      pointermove(event){if(gesture?.input==='pointer'&&event.pointerId===gesture.point.id)move(event,point(event,event.pointerId));},
      pointerup(event){if(gesture?.input==='pointer'&&event.pointerId===gesture.point.id)finish(event,point(event,event.pointerId));},
      pointercancel(event){if(gesture?.input==='pointer'&&event.pointerId===gesture.point.id)finish(event,point(event,event.pointerId),true);},
      lostpointercapture(event){if(gesture?.input==='pointer'&&event.pointerId===gesture.point.id)cancel();},
      touchstart(event){
        if(event.touches.length!==1){cancel();return;}
        const source=findSource(event.target),touch=event.touches[0];
        if(source)start(source,point(touch,touch.identifier),'touch');
      },
      touchmove(event){
        if(gesture?.input!=='touch')return;
        if(event.touches.length!==1){cancel();return;}
        const touch=[...event.touches].find(x=>x.identifier===gesture.point.id);
        if(touch)move(event,point(touch,touch.identifier));
      },
      touchend(event){
        if(gesture?.input!=='touch')return;
        const touch=[...event.changedTouches].find(x=>x.identifier===gesture.point.id);
        if(touch)finish(event,point(touch,touch.identifier));
      },
      touchcancel(){if(gesture?.input==='touch')cancel();},
      click(event){
        // Keyboard activation must still work immediately after a drag.
        if(event.detail!==0&&Date.now()<suppressUntil){event.preventDefault();event.stopImmediatePropagation();}
      },
      contextmenu(event){if(findSource(event.target))event.preventDefault();},
      keydown(event){if(event.key==='Escape'&&gesture?.active){event.preventDefault();cancel();}},
      scroll(){if(gesture&&!gesture.active)cancel();}
    };
    for(const [name,handler] of Object.entries(handlers))root.addEventListener(name,handler,{capture:true,passive:!['touchmove','touchend','pointermove','pointerup','pointercancel','click','contextmenu','keydown'].includes(name)});
    window.addEventListener('blur',cancel);
    return {cancel,destroy(){cancel();for(const [name,handler] of Object.entries(handlers))root.removeEventListener(name,handler,true);window.removeEventListener('blur',cancel);}};
  }});
})();
