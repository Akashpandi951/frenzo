import{c as b,l as T,h as M,i as _}from"./index-MyZip01K.js";/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const W=[["path",{d:"M20 6 9 17l-5-5",key:"1gmf2c"}]],I=b("check",W);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const p=[["polygon",{points:"6 3 20 12 6 21 6 3",key:"1oa8hb"}]],L=b("play",p);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const C=[["path",{d:"M18 6 6 18",key:"1bl5f8"}],["path",{d:"m6 6 12 12",key:"d8bk6v"}]],N=b("x",C);function O(e){let o=!1,f=0,v=!1,l=0,i=!1,n=null,r,c;const S=e.heartbeatMs??25e3,d=a=>{var s;(s=e.onStatusChange)==null||s.call(e,a)},g=()=>{r&&(clearTimeout(r),r=void 0),c&&(clearInterval(c),c=void 0)},m=a=>{if(o||r||i)return;const s=a??Math.min(1e4,800*Math.pow(1.6,f)),t=Math.floor(Math.random()*250);f+=1,r=setTimeout(()=>{r=void 0,y()},s+t)},y=async()=>{if(o||i)return;const a=T(),s=window.location.hostname.endsWith(".vercel.app")&&!localStorage.getItem("frenzo_server_url");if(!(a!=null&&a.accessToken)||s){i=!0,d("http-sync");return}d("connecting");try{const t=new WebSocket(M(e.path,a.accessToken));n=t,t.onopen=()=>{var u;if(o){t.close();return}v=!0,l=0,f=0,d("ws"),c&&clearInterval(c),c=setInterval(()=>{t.readyState===WebSocket.OPEN&&t.send(JSON.stringify({action:"ping",data:{ts:Date.now()}}))},S),(u=e.onOpen)==null||u.call(e,t)},t.onmessage=e.onMessage,t.onclose=async u=>{var w;if(c&&(clearInterval(c),c=void 0),(w=e.onClose)==null||w.call(e,u),!o){if(u.code===4001){const k=await _();if(!(k!=null&&k.accessToken))return;m(300);return}if(!v&&(l+=1,l>=2)){i=!0,n=null,d("http-sync");return}m()}}}catch{if(!v&&(l+=1,l>=2)){i=!0,d("http-sync");return}m()}},h=()=>{o||i||document.visibilityState!=="hidden"&&(!n||n.readyState===WebSocket.CLOSED)&&(g(),f=0,y())};return window.addEventListener("online",h),document.addEventListener("visibilitychange",h),y(),{getSocket:()=>n,isHttpFallback:()=>i,dispose:()=>{o=!0,window.removeEventListener("online",h),document.removeEventListener("visibilitychange",h),g(),n==null||n.close(),n=null}}}export{I as C,L as P,N as X,O as c};
