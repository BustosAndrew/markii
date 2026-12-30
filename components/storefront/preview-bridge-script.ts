/**
 * What runs inside the builder's preview (`PreviewBridge`), as a fixed string:
 * the page keeps its own origin, so everything it tells the editor and
 * everything the editor tells it is a `postMessage` checked against that one
 * origin. In its own file so a test can run the script itself.
 *
 * **It decides nothing about the design** (D175). It knows which element is
 * under the pointer and where its neighbours are; the editor knows the tree and
 * the block registry. So a drag starts by asking the editor which containers
 * take this block (`markii:slots`), only those are ever offered, and a drop is
 * reported as "in this container, before or after that block", for the editor
 * to turn into a registry action. There is no free positioning to report.
 *
 * To the editor: `location`, `select`, `drag-start`, `drop`, `drag-end`,
 * `open-text`, `text`, `key`, `do`. From it: `state`, `slots`, `over`,
 * `release`, `cancel`, `edit-text`.
 *
 * Selection and hover are drawn with style rules, and the toolbar and drop line
 * in a shadow root outside `<body>`: React owns the page's elements, and an
 * attribute set on one before hydration is a mismatch.
 */
export const bridgeScript = (parent: string) => `(function(){
var P=${JSON.stringify(parent)};
var N="[data-mk-node]";
var root=document.documentElement;
function post(m){try{window.parent.postMessage(m,P)}catch(e){}}
function clean(id){return id?String(id).replace(/[^a-z0-9_]/g,""):""}
function idOf(el){return el.getAttribute("data-mk-node")}
function up(el){return el&&el.parentElement?el.parentElement.closest(N):null}
function docOf(el){var d=el.closest("[data-mk-doc]");return d?d.getAttribute("data-mk-doc"):null}
function nodeAt(t){return t&&t.closest?t.closest(N):null}
function byId(id){id=clean(id);return id?document.querySelector('[data-mk-node="'+id+'"]'):null}

var key="mk-scroll:"+location.pathname+location.search;
try{var y0=sessionStorage.getItem(key);if(y0){window.scrollTo(0,+y0)}}catch(e){}
window.addEventListener("pagehide",function(){try{sessionStorage.setItem(key,String(window.scrollY))}catch(e){}});

var S={edit:false,canMove:false,selected:[],primary:"",label:"",scale:1,empties:[]};
var rules=null,host=null,bar=null,grip=null,line=null,box=null,tools={};
var press=null,drag=null,editing=null,skipClick=false,lastId="",frame=0;

/* ---- drawing ---- */
function build(){
  if(host)return;
  host=document.createElement("div");
  host.setAttribute("data-mk-tools","");
  host.style.cssText="all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important";
  var sh=host.attachShadow({mode:"open"});
  sh.innerHTML='<style>'
    +'.bar{position:fixed;display:none;align-items:stretch;transform-origin:left bottom;pointer-events:auto;font:500 12px/1.25 system-ui,sans-serif;background:#C9184A;color:#fff;border-radius:4px;overflow:hidden;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,.25)}'
    +'button{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:4px;padding:5px 7px;cursor:pointer}'
    +'button:hover{background:rgba(0,0,0,.18)}button:focus-visible{outline:2px solid #fff;outline-offset:-2px}'
    +'button[hidden]{display:none}'
    +'.grip{cursor:grab;touch-action:none;max-width:200px}.grip span{overflow:hidden;text-overflow:ellipsis}.grip.still{cursor:default}'
    +'svg{width:14px;height:14px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}'
    +'.line,.box{position:fixed;display:none;pointer-events:none}.line{background:#C9184A;border-radius:2px}.box{border:2px dashed #C9184A;box-sizing:border-box;border-radius:3px}'
    +'.box.in{background:rgba(201,24,74,.12)}'
    +'</style><div class="box"></div><div class="line"></div><div class="bar" role="toolbar" aria-label="Selected element">'
    +'<button type="button" class="grip" data-grip title="Drag to move"><svg viewBox="0 0 24 24"><path d="M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01"/></svg><span></span></button>'
    +'<button type="button" data-do="parent" title="Select what this is inside" aria-label="Select what this is inside"><svg viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>'
    +'<button type="button" data-do="ask" title="Describe a change to this element"><svg viewBox="0 0 24 24"><path d="M12 3l2 6 6 3-6 2-2 7-2-7-6-2 6-3z"/></svg>Ask AI</button>'
    +'<button type="button" data-do="duplicate" title="Duplicate" aria-label="Duplicate"><svg viewBox="0 0 24 24"><path d="M9 9h11v11H9zM5 15H4V4h11v1"/></svg></button>'
    +'<button type="button" data-do="remove" title="Delete" aria-label="Delete"><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>'
    +'</div>';
  bar=sh.querySelector(".bar");line=sh.querySelector(".line");box=sh.querySelector(".box");grip=sh.querySelector(".grip");
  Array.prototype.forEach.call(sh.querySelectorAll("[data-do]"),function(b){
    tools[b.getAttribute("data-do")]=b;
    b.addEventListener("click",function(){post({type:"markii:do",what:b.getAttribute("data-do")})});
  });
  bar.addEventListener("mousedown",function(e){e.preventDefault()});
  root.appendChild(host);
}
function px(n){return n/S.scale+"px"}
function paint(){
  if(!rules){rules=document.createElement("style");document.head.appendChild(rules)}
  var css="";
  if(S.edit){
    css+=N+"{cursor:default}"+N+":not(.mk-page):hover:not(:has("+N+":hover)){outline:"+px(1)+" dashed rgba(201,24,74,.7);outline-offset:-1px}";
    S.empties.forEach(function(id){css+='[data-mk-node="'+id+'"]{min-height:3.5rem;outline:1px dashed rgba(128,128,128,.6);outline-offset:-1px}'});
  }
  S.selected.forEach(function(id){css+='[data-mk-node="'+id+'"]{outline:'+px(2)+' solid #C9184A!important;outline-offset:-'+px(2)+'}'});
  if(drag){css+="*{cursor:grabbing!important}";(drag.ids||[]).forEach(function(id){css+='[data-mk-node="'+id+'"]{opacity:.45}'})}
  if(editing){css+='[data-mk-node="'+editing.id+'"]{cursor:text!important}'}
  rules.textContent=css;
  place();
}
function place(){
  if(!bar)return;
  var el=S.edit&&!drag&&!editing&&S.primary?byId(S.primary):null;
  var r=el&&!el.matches(".mk-page")?el.getBoundingClientRect():null;
  if(!r||r.bottom<0||r.top>innerHeight||(!r.width&&!r.height)){bar.style.display="none";return}
  bar.style.display="flex";
  var tall=26/S.scale,wide=bar.offsetWidth/S.scale;
  var top=r.top-tall>=0?r.top-tall:Math.max(0,r.top);
  bar.style.transform="scale("+1/S.scale+")";
  bar.style.transformOrigin="left top";
  bar.style.top=top+"px";
  bar.style.left=Math.max(0,Math.min(r.left,innerWidth-wide))+"px";
}
var waiting=false;
function later(){if(waiting)return;waiting=true;requestAnimationFrame(function(){waiting=false;place()})}
window.addEventListener("scroll",later,true);
window.addEventListener("resize",later);
window.addEventListener("load",later,true);
if(window.ResizeObserver&&document.body){new ResizeObserver(later).observe(document.body)}

/* ---- where a drop would land ---- */
function gap(r,x,y){var dx=Math.max(r.left-x,0,x-r.right),dy=Math.max(r.top-y,0,y-r.bottom);return dx*dx+dy*dy}
function beside(a,b){var o=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);return o>Math.min(a.height,b.height)/2}
function target(x,y){
  if(!drag||!drag.parents||x<0||y<0||x>innerWidth||y>innerHeight)return null;
  var c=nodeAt(document.elementFromPoint(x,y)),pick=null;
  while(c){
    if(drag.parents[idOf(c)]){
      pick=pick||c;
      /* Close to a container's own edge means next to it, not in it. */
      var r=c.getBoundingClientRect(),e=Math.min(12/S.scale,r.height/5);
      if(y-r.top>e&&r.bottom-y>e){pick=c;break}
    }
    c=up(c);
  }
  if(!pick)return null;
  var kids=Array.prototype.filter.call(pick.querySelectorAll(N),function(k){if(up(k)!==pick)return false;var q=k.getBoundingClientRect();return q.width>0||q.height>0});
  if(!kids.length)return{el:pick,ref:null,after:false};
  var best=kids[0],d=Infinity;
  kids.forEach(function(k){var g=gap(k.getBoundingClientRect(),x,y);if(g<d){d=g;best=k}});
  var b=best.getBoundingClientRect();
  var across=kids.some(function(k){return k!==best&&beside(k.getBoundingClientRect(),b)});
  var after=across?x>b.left+b.width/2:y>b.top+b.height/2;
  if(across&&getComputedStyle(pick).direction==="rtl")after=!after;
  return{el:pick,ref:best,after:after,across:across,right:across&&x>b.left+b.width/2,low:!across&&after};
}
function show(t){
  if(!line)return;
  if(!t){line.style.display=box.style.display="none";return}
  var r=t.el.getBoundingClientRect(),w=3/S.scale;
  box.style.display="block";box.className=t.ref?"box":"box in";
  box.style.left=r.left+"px";box.style.top=r.top+"px";box.style.width=r.width+"px";box.style.height=r.height+"px";
  if(!t.ref){line.style.display="none";return}
  var b=t.ref.getBoundingClientRect();
  line.style.display="block";
  if(t.across){line.style.left=(t.right?b.right:b.left)-w/2+"px";line.style.top=b.top+"px";line.style.width=w+"px";line.style.height=b.height+"px"}
  else{line.style.left=b.left+"px";line.style.top=(t.low?b.bottom:b.top)-w/2+"px";line.style.width=b.width+"px";line.style.height=w+"px"}
}
function tick(){
  frame=0;
  if(!drag)return;
  var edge=70;
  if(drag.x>=0&&drag.x<=innerWidth&&drag.y>=0&&drag.y<=innerHeight){
    if(drag.y<edge)window.scrollBy(0,-Math.ceil((edge-drag.y)/5));
    else if(drag.y>innerHeight-edge)window.scrollBy(0,Math.ceil((drag.y-innerHeight+edge)/5));
  }
  show(target(drag.x,drag.y));
  frame=requestAnimationFrame(tick);
}
function begin(d){drag=d;build();paint();if(!frame)frame=requestAnimationFrame(tick)}
function finish(drop){
  if(!drag)return;
  var t=drop?target(drag.x,drag.y):null;
  drag=null;if(frame){cancelAnimationFrame(frame);frame=0}
  show(null);paint();
  post(t?{type:"markii:drop",parentId:idOf(t.el),refId:t.ref?idOf(t.ref):null,after:t.after}:{type:"markii:drag-end"});
}

/* ---- typing on the page ---- */
function type(id,text,max){
  var el=byId(id);
  /* Only where what is shown is what is stored: a translation or a store value is not this block's text. */
  if(!el||editing)return;
  if(el.textContent.trim()!==String(text).trim()){post({type:"markii:do",what:"fields"});return}
  editing={el:el,id:clean(id),was:el.textContent,max:max||200};
  try{el.contentEditable="plaintext-only"}catch(e){el.contentEditable="true"}
  paint();el.focus({preventScroll:true});
  var g=getSelection();if(g){g.removeAllRanges();var a=document.createRange();a.selectNodeContents(el);g.addRange(a)}
}
function typed(save){
  if(!editing)return;
  var d=editing;editing=null;
  var text=d.el.textContent.replace(/\\s+/g," ").trim().slice(0,d.max);
  d.el.contentEditable="false";
  var g=getSelection();if(g)g.removeAllRanges();
  if(save&&text&&text!==d.was.trim())post({type:"markii:text",nodeId:d.id,text:text});
  else d.el.textContent=d.was;
  paint();
}

/* ---- the pointer: on the window, before the page's own handlers ---- */
function ours(e){return host&&e.target===host}
function inText(e){return editing&&editing.el.contains(e.target)}
function stop(e){e.preventDefault();e.stopImmediatePropagation()}
window.addEventListener("pointerdown",function(e){
  if(!S.edit||e.button!==0||inText(e))return;
  typed(true);
  skipClick=false;
  if(ours(e)){
    var at=e.composedPath()[0];
    if(at&&at.closest&&at.closest("[data-grip]")&&S.primary)press={x:e.clientX,y:e.clientY,id:S.primary,el:byId(S.primary)};
    return;
  }
  /* A finger on the page scrolls it. It drags by the toolbar's handle. */
  if(e.pointerType==="touch")return;
  var n=nodeAt(e.target);
  if(n&&up(n))press={x:e.clientX,y:e.clientY,id:idOf(n),el:n};
},true);
window.addEventListener("pointermove",function(e){
  /* Let go outside this frame, which was never told. */
  if(!e.buttons&&(press||drag&&!drag.outside)){press=null;finish(false);return}
  if(drag&&!drag.outside){drag.x=e.clientX;drag.y=e.clientY;return}
  if(!press||drag||!S.canMove||!press.el)return;
  if(Math.abs(e.clientX-press.x)+Math.abs(e.clientY-press.y)<6)return;
  try{root.setPointerCapture(e.pointerId)}catch(x){}
  begin({x:e.clientX,y:e.clientY,parents:null,ids:[press.id]});
  post({type:"markii:drag-start",nodeId:press.id,docId:docOf(press.el)});
},true);
window.addEventListener("pointerup",function(){
  press=null;
  if(drag&&!drag.outside){skipClick=true;setTimeout(function(){skipClick=false},60);finish(true)}
},true);
window.addEventListener("pointercancel",function(){press=null;if(drag&&!drag.outside)finish(false)},true);
/* Pressing on the page would start a text selection, open a menu or take the keyboard from the editor. */
window.addEventListener("mousedown",function(e){if(S.edit&&!ours(e)&&!inText(e)&&nodeAt(e.target))stop(e)},true);
window.addEventListener("dragstart",function(e){if(S.edit)e.preventDefault()},true);
window.addEventListener("click",function(e){
  if(!S.edit||ours(e)&&!skipClick)return;
  var n=nodeAt(e.target);
  if(skipClick){skipClick=false;stop(e);return}
  if(!n)return;
  stop(e);
  if(inText(e))return;
  /* The second click of a double click is on the same element, even if the page moved under it. */
  if(e.detail<2)lastId=idOf(n);
  if(e.detail<2)post({type:"markii:select",nodeId:lastId,docId:docOf(n),add:!!(e.ctrlKey||e.metaKey||e.shiftKey)});
},true);
window.addEventListener("dblclick",function(e){
  if(!S.edit||ours(e)||inText(e)||!nodeAt(e.target))return;
  stop(e);
  if(lastId)post({type:"markii:open-text",nodeId:lastId});
},true);
window.addEventListener("focusout",function(e){if(editing&&e.target===editing.el)typed(true)},true);

/* ---- the keyboard, when it is in here ---- */
window.addEventListener("keydown",function(e){
  if(editing){
    if(e.key==="Enter"){stop(e);typed(true)}else if(e.key==="Escape"){stop(e);typed(false)}
    return;
  }
  if(drag&&e.key==="Escape"){stop(e);finish(false);return}
  if(!S.edit||/^(INPUT|TEXTAREA|SELECT)$/.test(e.target&&e.target.tagName||""))return;
  var mod=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();
  if(mod?"zyxcvd".indexOf(k)<0||k.length!==1:e.altKey?k!=="arrowup"&&k!=="arrowdown":k!=="escape"&&k!=="delete"&&k!=="backspace")return;
  stop(e);
  post({type:"markii:key",key:k,mod:mod,shift:e.shiftKey,alt:e.altKey});
},true);

window.addEventListener("message",function(e){
  if(e.origin!==P)return;
  var d=e.data||{};
  if(d.type==="markii:state"){
    S={edit:!!d.edit,canMove:!!d.canMove,selected:(d.selected||[]).map(clean).filter(Boolean),primary:clean(d.primary),label:String(d.label||""),scale:d.scale>0?d.scale:1,empties:(d.empties||[]).map(clean).filter(Boolean)};
    if(!S.edit){press=null;typed(true);if(drag)finish(false)}
    build();
    grip.querySelector("span").textContent=S.label;grip.className=d.canEdit?"grip":"grip still";
    tools.duplicate.hidden=tools.remove.hidden=!d.canEdit;tools.ask.hidden=!d.canAsk;
    paint();
    if(S.primary&&d.scroll){var n=byId(S.primary);if(n)n.scrollIntoView({block:"nearest",behavior:"smooth"})}
  }else if(d.type==="markii:slots"){
    var parents={};(d.parents||[]).forEach(function(id){parents[clean(id)]=1});
    if(d.outside)begin({x:-1,y:-1,parents:parents,ids:[],outside:true});
    else if(drag){drag.parents=parents;drag.ids=(d.ids||[]).map(clean);paint()}
  }else if(d.type==="markii:over"){
    if(drag&&drag.outside){drag.x=+d.x;drag.y=+d.y}
  }else if(d.type==="markii:release"){
    if(drag&&drag.outside){drag.x=+d.x;drag.y=+d.y;finish(true)}
  }else if(d.type==="markii:cancel"){finish(false)}
  else if(d.type==="markii:edit-text"){type(d.nodeId,d.text,+d.max)}
});
post({type:"markii:location",path:location.pathname+location.search});
})();`;
