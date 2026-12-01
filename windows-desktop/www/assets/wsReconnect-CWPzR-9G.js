import{c as h,l as k,g as b,i as g}from"./index-DjD5HJjY.js";/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const T=[["path",{d:"M20 6 9 17l-5-5",key:"1gmf2c"}]],E=h("check",T);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const w=[["polygon",{points:"6 3 20 12 6 21 6 3",key:"1oa8hb"}]],L=h("play",w);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const M=[["path",{d:"M18 6 6 18",key:"1bl5f8"}],["path",{d:"m6 6 12 12",key:"d8bk6v"}]],W=h("x",M);function _(n){let i=!1,s=0,c=null,a,t;const y=n.heartbeatMs??25e3,v=()=>{a&&(clearTimeout(a),a=void 0),t&&(clearInterval(t),t=void 0)},d=r=>{if(i||a)return;const e=r??Math.min(1e4,800*Math.pow(1.6,s)),o=Math.floor(Math.random()*250);s+=1,a=setTimeout(()=>{a=void 0,f()},e+o)},f=async()=>{if(i)return;const r=k();if(r!=null&&r.accessToken)try{const e=new WebSocket(b(n.path,r.accessToken));c=e,e.onopen=()=>{var o;if(i){e.close();return}s=0,t&&clearInterval(t),t=setInterval(()=>{e.readyState===WebSocket.OPEN&&e.send(JSON.stringify({action:"ping",data:{ts:Date.now()}}))},y),(o=n.onOpen)==null||o.call(n,e)},e.onmessage=n.onMessage,e.onclose=async o=>{var m;if(t&&(clearInterval(t),t=void 0),(m=n.onClose)==null||m.call(n,o),!i){if(o.code===4001){const u=await g();if(!(u!=null&&u.accessToken))return;d(300);return}d()}}}catch{d()}},l=()=>{i||document.visibilityState!=="hidden"&&(!c||c.readyState===WebSocket.CLOSED)&&(v(),s=0,f())};return window.addEventListener("online",l),document.addEventListener("visibilitychange",l),f(),{getSocket:()=>c,dispose:()=>{i=!0,window.removeEventListener("online",l),document.removeEventListener("visibilitychange",l),v(),c==null||c.close(),c=null}}}export{E as C,L as P,W as X,_ as c};
