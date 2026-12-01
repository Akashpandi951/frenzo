import{c as k,l as w,h as T,i as M}from"./index-CyRE3T1y.js";/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const C=[["path",{d:"M20 6 9 17l-5-5",key:"1gmf2c"}]],_=k("check",C);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const E=[["polygon",{points:"6 3 20 12 6 21 6 3",key:"1oa8hb"}]],I=k("play",E);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const L=[["path",{d:"M18 6 6 18",key:"1bl5f8"}],["path",{d:"m6 6 12 12",key:"d8bk6v"}]],N=k("x",L);function O(t){let r=!1,u=0,h=!1,l=0,i=!1,n=null,s,c;const S=t.heartbeatMs??25e3,d=a=>{var e;(e=t.onStatusChange)==null||e.call(t,a)},b=()=>{s&&(clearTimeout(s),s=void 0),c&&(clearInterval(c),c=void 0)},v=a=>{if(r||s||i)return;const e=a??Math.min(1e4,800*Math.pow(1.6,u)),o=Math.floor(Math.random()*250);u+=1,s=setTimeout(()=>{s=void 0,y()},e+o)},y=async()=>{if(r||i)return;const a=w();if(!(a!=null&&a.accessToken)){i=!0,d("http-sync");return}d("connecting");try{const e=new WebSocket(T(t.path,a.accessToken));n=e,e.onopen=()=>{var o;if(r){e.close();return}h=!0,l=0,u=0,d("ws"),c&&clearInterval(c),c=setInterval(()=>{e.readyState===WebSocket.OPEN&&e.send(JSON.stringify({action:"ping",data:{ts:Date.now()}}))},S),(o=t.onOpen)==null||o.call(t,e)},e.onmessage=t.onMessage,e.onclose=async o=>{var g;if(c&&(clearInterval(c),c=void 0),(g=t.onClose)==null||g.call(t,o),!r){if(o.code===4001){const m=await M();if(!(m!=null&&m.accessToken))return;v(300);return}if(!h&&(l+=1,l>=2)){i=!0,n=null,d("http-sync");return}v()}}}catch{if(!h&&(l+=1,l>=2)){i=!0,d("http-sync");return}v()}},f=()=>{r||i||document.visibilityState!=="hidden"&&(!n||n.readyState===WebSocket.CLOSED)&&(b(),u=0,y())};return window.addEventListener("online",f),document.addEventListener("visibilitychange",f),y(),{getSocket:()=>n,isHttpFallback:()=>i,dispose:()=>{r=!0,window.removeEventListener("online",f),document.removeEventListener("visibilitychange",f),b(),n==null||n.close(),n=null}}}export{_ as C,I as P,N as X,O as c};
