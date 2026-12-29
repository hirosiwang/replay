const $=id=>document.getElementById(id);
function canvas(el){
  const w=el.clientWidth,h=el.clientHeight,r=devicePixelRatio||1;
  el.width=w*r;el.height=h*r;
  const ctx=el.getContext('2d');ctx.scale(r,r);ctx.font='12px system-ui';
  return [ctx,w,h];
}
function createView(chart,info,title,secondary){
  let offset=0,count=secondary?48:100,hover,drag,lines=[];
  let stepWidth,fromY;
  chart.title='左键拖动测距 · Alt / Option + 拖动按 MT4 Point 测距 · Shift + 拖动平移';
  function paint(){
    if(!game||!chart.clientWidth)return;
    const tf=secondary?higherPeriod(s.tf):s.tf;
    const period={1:'1小时',4:'4小时',24:'日线',168:'周线'}[tf];
    title.textContent=displaySymbol(s.symbol)+' · '+period+' · '+s.source;
    const [ctx,w,h]=canvas(chart),right=w-86,base=h-30;
    const bars=game.series?.[tf]??candles(game.rows,s.i,tf,count+offset);
    if(!bars.length){
      info.textContent='等待 MT4 加载该周期历史…';
      if(secondary)$('phase').textContent='';
      fromY=null;
      return;
    }
    offset=Math.min(offset,Math.max(0,bars.length-count));
    const view=bars.slice(Math.max(0,bars.length-offset-count),bars.length-offset);
    const o=s.orders.find(v=>v.id===selected);
    const extremes=view.flatMap(r=>[r[2],r[3]]);
    const guideDistance=game.guideDistance;
    const guides=secondary||offset?[]:[game.price-guideDistance,game.price+guideDistance];
    // Only visible candles set the scale. Order and guide lines are overlays.
    const top=Math.max(...extremes),bottom=Math.min(...extremes);
    const span=top-bottom||top*.001;
    const high=top===bottom?top+span/2:top;
    const y=v=>18+(high-v)*(base-36)/span;
    fromY=v=>high-(v-18)*span/(base-36);
    stepWidth=right/(view.length+3);
    const x=i=>(i+.6)*stepWidth;
    function line(x1,y1,x2,y2,color,dash=[]){
      ctx.strokeStyle=color;ctx.setLineDash(dash);ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
    }
    for(let i=0;i<=6;i++){
      const v=high-i*span/6;line(0,y(v),right,y(v),'#e9eef4');
      ctx.fillStyle='#6b7a8e';ctx.fillText(px(v),right+7,y(v)+4);
    }
    for(const price of guides){
      const pos=y(price);
      if(pos>=0&&pos<=base)line(0,pos,right,pos,'#E5AC00');
    }
    view.forEach(([t,a,b,c,d],i)=>{
      if(i%Math.ceil(view.length/Math.max(2,Math.floor(right/115)))===0){
        ctx.fillStyle='#718098';ctx.fillText(date(t).slice(5,tf>=24?10:16),x(i),h-9);
      }
      const col=d>=a?'#058d7c':'#df4e60',width=Math.max(1,stepWidth*.72);
      line(x(i),y(b),x(i),y(c),col);ctx.fillStyle=col;
      ctx.fillRect(x(i)-width/2,Math.min(y(a),y(d)),width,Math.max(1,Math.abs(y(a)-y(d))));
    });
    lines=[];
    function mark(v,col,name,key){
      if(!v||offset)return;
      const pos=drag?.key===key&&key?drag.y:y(v);
      if(pos<10||pos>base-10)return;
      line(0,pos,right,pos,col,[5,4]);ctx.fillStyle=col;
      ctx.fillRect(right,pos-10,86,20);ctx.fillStyle='white';ctx.fillText(px(fromY(pos)),right+5,pos+4);
      ctx.fillStyle=col;ctx.fillText(name,6,pos-4);
      if(key&&!game.series)lines.push({key,pos});
    }
    if(game.spread&&$('showAsk').checked&&!offset&&y(game.ask())>=0&&y(game.ask())<=base)
      line(0,y(game.ask()),right,y(game.ask()),'#da8191',[2,3]);
    mark(game.price,'#4d6077','');
    const orderLine=s.pending.find(p=>p.id===selected);
    if(orderLine){
      mark(orderLine.entry,'#7741bb',orderLine.type+' #'+orderLine.id,'entry');
      mark(orderLine.sl,'#d44451','挂单止损','sl');
      mark(orderLine.tp,'#008572','挂单止盈','tp');
    }
    if(o){
      mark(o.entry,'#255de2','开仓 #'+o.id);
      if(splitting){
        mark(field('ssl'),'#d44451','新止损');
        mark(field('stp'),'#008572','新止盈');
      }else{
        mark(o.sl,'#d44451','止损','sl');
        mark(o.tp,'#008572','止盈','tp');
      }
    }
    game.editOverlay?.(mark);
    const barAt=pos=>Math.min(view.length-1,Math.max(0,Math.floor(pos/stepWidth)));
    const i=hover?barAt(hover.x):view.length-1;
    if(hover&&!drag){
      line(x(i),0,x(i),base,'#93a2b5',[3,3]);line(0,hover.y,right,hover.y,'#93a2b5',[3,3]);
      ctx.fillStyle='#334564';ctx.fillText(px(fromY(hover.y)),right+4,hover.y-3);
    }
    if(!secondary && selected!=null){
      const trade=o??s.history.find(v=>v.id===selected);
      const index=trade&&game.series?view.findIndex((v,i)=>trade.opened>=v[0]&&trade.opened<(view[i+1]?.[0]??v[0]+tf*3600)):trade?entryIndex(game.rows,trade.entryEnd??trade.opened,tf,view):-1;
      if(index>=0){
        const cx=x(index),cy=y(trade.entry);
        ctx.save();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(cx,cy,5,0,2*Math.PI);
        ctx.fillStyle='#255de2';
        ctx.fill();
        ctx.strokeStyle='white';
        ctx.lineWidth=2;
        ctx.stroke();
        ctx.restore();
      }
    }
    if(drag?.moved&&!drag.key&&!drag.pan&&hover){
      const endX=Math.max(0,Math.min(right,hover.x)),endY=Math.max(0,Math.min(base,hover.y));
      const barsApart=Math.abs(barAt(endX)-barAt(drag.x));
      const price=px(fromY(endY));
      const delta=Math.abs(Number(price)-Number(px(fromY(drag.y))));
      const unit=drag.mt4?game.tick:point();
      const distance=Number((delta/unit).toFixed(drag.mt4?0:game.spec.digits));
      const label=barsApart+' 根 / '+distance+(drag.mt4?' Point':' 点')+' / '+price;
      ctx.save();
      const color='#2458c6';
      line(drag.x,drag.y,endX,endY,color);
      line(0,endY,right,endY,color,[3,4]);
      ctx.fillStyle=color;
      for(const [cx,cy] of [[drag.x,drag.y],[endX,endY]]){
        ctx.beginPath();ctx.arc(cx,cy,3,0,Math.PI*2);ctx.fill();
      }
      ctx.font='600 13px system-ui';
      const width=Math.min(w-8,Math.ceil(ctx.measureText(label).width)+18);
      const left=Math.max(4,Math.min(w-width-4,endX+width+16<w?endX+12:endX-width-12));
      const top=Math.max(2,Math.min(base-28,endY>=42?endY-38:endY+12));
      ctx.fillStyle='#142b49';ctx.fillRect(left,top,width,26);
      ctx.fillStyle='white';ctx.fillText(label,left+9,top+18,width-18);
      ctx.restore();
    }
    const [t,a,b,c,d]=view[i];
    const next=game.rows[s.i+1];
    const pending=game.series?false:next?barStart(next,tf)===bars.at(-1)[0]:bars.at(-1)[0]+tf>game.time;
    const forming=t===bars.at(-1)[0]&&pending;
    if(secondary)$('phase').textContent=game.series?'MT4 服务器时间':pending?'形成中':'已收盘';
    info.replaceChildren(...[date(t)+(forming?' · 形成中':''),'开 '+px(a),'高 '+px(b),'低 '+px(c),'收 '+px(d)].map(value=>{
      const field=document.createElement('span');field.textContent=value;return field;
    }));
  }
  chart.onwheel=e=>{if(drag)return;e.preventDefault();count=Math.max(15,Math.min(360,count+(e.deltaY>0?10:-10)));paint()};
  chart.onpointerdown=e=>{
    if(!game||!fromY||e.button!==0||drag)return;
    pause();chart.setPointerCapture(e.pointerId);
    const pan=e.shiftKey||e.pointerType==='touch';
    const near=!e.shiftKey && !e.altKey && !picking && lines.find(l=>Math.abs(l.pos-e.offsetY)<7);
    const measure=!near&&!pan&&e.offsetX<chart.clientWidth-86&&e.offsetY<chart.clientHeight-30;
    drag={key:near?.key,pan:!measure&&!near,mt4:e.altKey,x:e.offsetX,y:e.offsetY,offset,pick:picking,pointer:e.pointerId};
  };
  chart.onpointermove=e=>{
    if(drag&&drag.pointer!==e.pointerId)return;
    hover={x:e.offsetX,y:e.offsetY};
    if(drag && Math.hypot(e.offsetX-drag.x,e.offsetY-drag.y)>4)drag.moved=true;
    if(drag?.key)drag.y=e.offsetY;
    else if(drag?.moved&&drag.pan)offset=Math.max(0,drag.offset+Math.round((e.offsetX-drag.x)/stepWidth));
    const resize=drag?drag.key:!picking&&!e.altKey&&lines.some(l=>Math.abs(l.pos-e.offsetY)<7);
    chart.style.cursor=drag?.pan?'grabbing':!drag&&e.shiftKey?'grab':resize?'ns-resize':'crosshair';
    paint();
  };
  chart.onpointerup=e=>{
    if(!drag||drag.pointer!==e.pointerId)return;
    const old=drag;drag=null;chart.style.cursor='crosshair';
    if(picking && old.pick===picking && !old.moved &&
        Math.hypot(e.offsetX-old.x,e.offsetY-old.y)<=4 &&
        e.offsetX>=0 && e.offsetX<chart.clientWidth && e.offsetY>=0 && e.offsetY<chart.clientHeight-30){
      const input=$(picking);
      if(picking==='limitPrice')following=false;
      input.value=px(fromY(e.offsetY));
      input.blur();pickMode(null);input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    if(old?.key&&old.moved){
      const value=px(fromY(old.y));
      if(s.pending.some(p=>p.id===selected))editPending(selected,old.key,value);
      else manage(selected,false,old.key,value);
    }
    draw();
  };
  chart.onpointercancel=chart.onlostpointercapture=e=>{
    if(drag?.pointer===e.pointerId){drag=hover=null;chart.style.cursor='crosshair';paint()}
  };
  chart.onpointerleave=()=>{hover=null;paint()};
  new ResizeObserver(paint).observe(chart);
  return {paint,reset(){offset=0;hover=drag=null}};
}
$('showAsk').onchange=draw;
const views=[
  createView($('chart'),$('info'),$('mainTitle'),false),
  createView($('subChart'),$('subInfo'),$('subTitle'),true)
];
function resetViews(){views.forEach(view=>view.reset())}
function draw(){views.forEach(view=>view.paint())}
const charts=$('charts'),split=$('split');
$('layout').onclick=()=>{
  const single=charts.classList.toggle('single');
  $('layout').textContent=single?'双图':'单图';
  draw();
};
// Keep each divider relative to its own grid, even when the window changes size.
function divider(handle, grid, property, vertical, fromEnd, min, max){
  handle.onpointerdown=e=>{
    if(e.button!==0)return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
  };
  handle.onpointermove=e=>{
    if(!handle.hasPointerCapture(e.pointerId))return;
    const rect=grid.getBoundingClientRect(), css=getComputedStyle(grid);
    const pad=parseFloat(vertical?css.paddingTop:css.paddingLeft)||0;
    const size=(vertical?rect.height:rect.width)-2*pad;
    const pos=(vertical?e.clientY-rect.top:e.clientX-rect.left)-pad;
    const ratio=100*((fromEnd?size-pos:pos)-6)/size;
    grid.style.setProperty(property,Math.max(min,Math.min(max,ratio))+'%');
  };
  handle.ondblclick=()=>grid.style.removeProperty(property);
}
divider(split,charts,'--ratio',false,false,35,75);
divider($('heightSplit'),$('workspace'),'--dock-height',true,true,10,75);
