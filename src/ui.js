const $=id=>document.getElementById(id), all=q=>document.querySelectorAll(q);
const money=v=>v.toLocaleString('en-US',{style:'currency',currency:'USD'});
const date=h=>new Date((h+8)*3600000).toISOString().slice(0,16).replace('T',' ');
const hour=d=>Date.parse(d+'T00:00:00+08:00')/3600000;
const field=id=>$(id).value===''?null:Number($(id).value);
const sign=v=>'<span class="'+(v>=0?'up':'down')+'">'+money(v)+'</span>';
let game,s,id,timer,tab=0,selected,confirmAction,toast;
const prefix='fx.replay.v1.';
function notify(msg){
  $('toast').textContent=msg;$('toast').hidden=false;
  clearTimeout(toast);toast=setTimeout(()=>$('toast').hidden=true,3500);
}
function attempt(fn){try{fn()}catch(e){pause();notify(e.message)}}
function pause(){clearInterval(timer);timer=null;$('play').textContent='▶ 播放'}
let dirty=false;
function statusChanged(changed=true){
  dirty=changed;
  $('saved').textContent=changed?'● 未保存':'已保存';
  $('saved').style.color=changed?'#ffcc76':'';
}
window.addEventListener('beforeunload',e=>{
  if(dirty){e.preventDefault();e.returnValue=true}
});
$('manualSave').onclick=()=>{
  if(!s)return;
  pause();
  try{
    localStorage.setItem(prefix+id,JSON.stringify(s));localStorage.setItem('fx.last',id);
    statusChanged(false);menu();notify('复盘进度已保存');
  }catch(e){$('saved').textContent='保存失败，请导出存档'}
};
for(const feed of FEEDS)feed.rows.history=feed.history;
function feedFor(x){
  if(!x)return;
  const feed=FEEDS.find(f=>f.source===x.source&&f.symbol===x.symbol);
  if(feed||x.source!=='EBC'||!Number.isInteger(x.i))return feed;
  // The bundled history was renamed. Only restore matching saved timelines.
  return FEEDS.find(f=>f.source==='DEMO'&&f.symbol===x.symbol&&
    f.rows[x.i]?.[0]===x.hour&&f.rows[x.end]?.[0]===x.last);
}
const displaySymbol=symbol=>symbol.replace(/^([A-Za-z]{3})([A-Za-z]{3})$/, '$1/$2');
function rowsFor(x){
  const feed=feedFor(x);
  check(feed,'缺少该存档对应的交易商或交易品种，请恢复行情并重新构建');
  x.source=feed.source;
  return feed.rows;
}
function sessionLabel(state,key){
  const name=typeof state.name==='string'?state.name.trim():'';
  const detail=key?date(state.start).slice(0,10)+' · '+key.slice(-4):'新复盘';
  return [name,state.symbol,feedFor(state)?.source??state.source,detail].filter(Boolean).join(' · ');
}
const sessionList=$('sessionList');
function deleteSession(key,label){
  pause();
  const current=key===id;
  const note=current?'当前进度仍留在页面，可重新保存。':'删除后无法恢复。';
  if(!window.confirm('删除复盘「'+label+'」？\n'+note))return;
  localStorage.removeItem(prefix+key);
  if(localStorage.getItem('fx.last')===key)localStorage.removeItem('fx.last');
  if(current)statusChanged();
  menu();
  $('sessions').focus();
  notify(current?'已删除存档，当前进度未保存':'已删除复盘');
}
function menu(){
  const trigger=$('sessions');
  trigger.title=trigger.textContent=s?sessionLabel(s,localStorage.getItem(prefix+id)?id:null):'历史复盘';
  sessionList.replaceChildren();
  for(const k of Object.keys(localStorage).filter(k=>k.startsWith(prefix)).sort().reverse()){
    const saved=JSON.parse(localStorage[k]);
    if(!feedFor(saved))continue;
    const key=k.slice(prefix.length),label=sessionLabel(saved,key);
    const row=document.createElement('div'),open=document.createElement('button'),remove=document.createElement('button');
    open.textContent=label;
    if(key===id)open.setAttribute('aria-current','true');
    open.onclick=()=>attempt(()=>{
      sessionList.hidePopover();
      if(key===id)return;
      const x=JSON.parse(localStorage.getItem(k));
      check(x,'该存档已删除');
      activate(new Replay(rowsFor(x),x),key);
    });
    remove.textContent='删除';
    remove.setAttribute('aria-label','删除 '+label);
    remove.onclick=()=>attempt(()=>deleteSession(key,label));
    row.append(open,remove);
    sessionList.append(row);
  }
}
function placeSessions(){
  const rect=$('sessions').getBoundingClientRect();
  sessionList.style.top=rect.bottom+6+'px';
  sessionList.style.right=Math.max(6,Math.min(innerWidth-rect.right,innerWidth-476))+'px';
}
sessionList.addEventListener('beforetoggle',e=>{
  if(e.newState==='open'){pause();placeSessions();attempt(menu)}
});
window.addEventListener('resize',placeSessions);
document.querySelector('header').addEventListener('scroll',placeSessions);
function activate(g,key){
  pause();
  if(dirty&&!window.confirm('当前复盘有未保存的进度。放弃这些更改并继续？')){
    return;
  }
  if(g.s.defaultQty!=null)g.checkSize(g.s.defaultQty);
  game=g;s=g.s;id=key??String(Date.now());tab=0;selected=null;resetViews();
  $('manualSave').disabled=false;
  resetQty();$('sl').value=$('tp').value='';
  following=true;$('life').value='gtc';$('deadline').value='';pickMode(null);
  statusChanged(!key);render();
  try{menu()}catch(e){notify('浏览器存储不可用，请使用导出存档')}
}
function modal(title,html,action){
  pause();$('error').textContent='';$('fields').innerHTML='<h3>'+title+'</h3>'+html;
  confirmAction=action;$('dlg').showModal();
}
$('form').onsubmit=e=>{e.preventDefault();try{confirmAction();$('dlg').close()}catch(err){$('error').textContent=err.message}};
$('cancel').onclick=()=>$('dlg').close();
function input(label,key,val='',type='number'){
  return '<label class="line">'+label+'<input id="'+key+'" type="'+type+'" '+(type==='number'?'step="any"':'required')+' value="'+(val??'')+'"></label>';
}
const presets={
  XAUUSD:[26,-50.847,25.922],EURUSD:[26,-4.697,1.38],
  USDJPY:[15,5.796,-15.32],USDCHF:[18,4.71,-13.65],GBPUSD:[16,-4.01,-2.72]
};
const defaultLots=0.02;
const presetKey=feed=>'fx.cost.'+JSON.stringify([feed.source,feed.symbol]);
function readPreset(feed){
  try{return JSON.parse(localStorage.getItem(presetKey(feed)))||{}}catch{return {}}
}
function checkedQty(max){
  const q=field('defaultQty');
  lots(q);
  check(!max||q<=max,'单笔最多 '+max+' 手');
  return q;
}
function resetQty(){
  const q=s.defaultQty??0.01; // Legacy sessions used 0.01 lots.
  $('qty').value=q.toFixed(2);
  $('setQty').title='设置默认手数 · 当前 '+q.toFixed(2)+' 手';
}
$('setQty').onclick=()=>{
  if(!game)return;
  modal('默认手数',input('每次下单手数','defaultQty',(s.defaultQty??0.01).toFixed(2))+
    '<small>应用到本次复盘和该交易商、品种的个人预设。已有持仓和挂单保持不变。</small>',()=>{
      const q=checkedQty(game.cost.maxLots);
      localStorage.setItem(presetKey(s),JSON.stringify({...readPreset(s),defaultQty:q}));
      s.defaultQty=q;resetQty();statusChanged();risk();
    });
};
function costForm(){
  return input('默认手数','defaultQty',defaultLots)+'<details id="costForm"><summary>交易成本及挂单设置 · <span id="costLabel"></span></summary>'+
    '<label class="line">参数预设<select id="preset"><option value="ebc">EBC 参考</option><option value="off">零成本</option><option value="mine">个人预设</option></select></label>'+
    '<small id="presetNote"></small>'+
    '<p><label><input type="checkbox" id="hasSpread"> 固定点差</label></p>'+
    input('点差 Point','spread')+input('最小距离 Point','distance')+
    '<p><label><input type="checkbox" id="hasSwap"> 隔夜利息 · 纽约 17:00</label></p>'+
    '<label class="line">每日单位<select id="swapUnit"><option>Point</option><option>USD / 手</option></select></label>'+
    input('多单','swapLong')+input('空单','swapShort')+
    '<label class="line">三倍计息日<select id="triple"><option>关闭</option><option>周一</option><option>周二</option><option>周三</option><option>周四</option><option>周五</option></select></label>'+
    '<p id="preview" class="muted"></p><button id="savePreset" type="button">保存本品种个人预设</button></details>';
}
function readCost(){
  return {spread:$('hasSpread').checked?field('spread'):0,distance:field('distance'),
    long:$('hasSwap').checked?field('swapLong'):0,short:$('hasSwap').checked?field('swapShort'):0,
    usd:$('swapUnit').selectedIndex===1,triple:$('triple').selectedIndex,
    maxLots:Number($('preset').dataset.maxLots)||null};
}
function configure(feed,spec){
  const code=feed.symbol.toUpperCase().split(/[.#_-]/)[0],values=presets[code];
  const key=presetKey(feed),saved=readPreset(feed);
  $('defaultQty').value=(Number.isFinite(saved.defaultQty)?saved.defaultQty:defaultLots).toFixed(2);
  let mine=Number.isFinite(saved.spread)?saved:null;
  const factor=$('volatilityFactor');
  factor.value=saved.volatilityFactor??defaultVolatility(feed.symbol);
  factor.oninput=()=>{
    const value=field('volatilityFactor');
    const unit=code==='XAUUSD'?' 美元':' 点';
    $('guidePreview').textContent=value>0&&Number.isFinite(value*50)?
      '主图黄线 · 现价上下各 '+Number(guidePoints(value).toFixed(6))+unit+'（50 × 系数）':'波动系数必须大于 0';
  };
  factor.oninput();
  const menu=$('preset');
  menu.options[0].disabled=!values;menu.options[2].disabled=!mine;
  menu.value=mine?'mine':values&&['DEMO','EBC'].includes(feed.source)?'ebc':'off';
  function preview(){
    const c=readCost(),tick=10**(-spec.digits);
    $('costLabel').textContent=menu.selectedOptions[0].text+' · '+c.spread+' Point';
    const rate=spec.rate==='inverse'?1/feed.rows[0][4]:$('conversion').hidden?1:field('conversionRate');
    const unit=c.usd?1:tick*field('contract')*rate,q=field('defaultQty')||0;
    $('preview').textContent='实际价差 '+(tick*c.spread).toFixed(spec.digits)+' · '+q.toFixed(2)+' 手每日约 USD '+
      '多 '+(unit*c.long*q).toFixed(5)+' / 空 '+(unit*c.short*q).toFixed(5)+
      (spec.rate==='inverse'?'（按首条报价预览，结算时换算）':'');
    $('spread').disabled=!$('hasSpread').checked;
    for(const id of ['swapLong','swapShort','swapUnit','triple'])$(id).disabled=!$('hasSwap').checked;
  }
  function loadCost(){
    const [spread,long,short]=values||[];
    const c=menu.value==='mine'?mine:menu.value==='off'?zeroCosts:{spread,long,short,distance:50,triple:3};
    menu.dataset.maxLots=menu.value==='ebc'?40:c.maxLots||'';
    $('presetNote').textContent=menu.value==='ebc'?'浮动点差按固定值模拟，'+(['XAUUSD','EURUSD'].includes(code)?'取自单次报价':'点差为估算')+'。库存费采用合约截图快照，单笔上限 40 手。':'按品种自定义，负值为支出。';
    $('hasSpread').checked=!!c.spread;$('hasSwap').checked=!!(c.long||c.short);
    $('spread').value=c.spread;$('distance').value=c.distance;
    $('swapLong').value=c.long;$('swapShort').value=c.short;
    $('triple').selectedIndex=c.triple;$('swapUnit').selectedIndex=c.usd?1:0;
    preview();
  }
  menu.onchange=loadCost;
  $('defaultQty').oninput=$('costForm').oninput=$('contract').oninput=$('conversionRate').oninput=preview;
  $('savePreset').onclick=()=>attempt(()=>{
    const c=readCost();
    check([c.spread,c.long,c.short,c.distance].every(Number.isFinite)&&c.spread>=0&&c.distance>=0,'参数无效');
    const volatilityFactor=field('volatilityFactor');
    guidePoints(volatilityFactor);
    localStorage.setItem(key,JSON.stringify({...c,volatilityFactor,defaultQty:checkedQty(c.maxLots)}));mine=c;
    menu.options[2].disabled=false;menu.value='mine';loadCost();$('presetNote').textContent='已保存，下次新建时自动加载。';
  });
  loadCost();
}
function create(){
  modal('新建复盘','<label class="line">交易商<select id="broker"></select></label>'+
    '<label class="line">交易品种<select id="asset"></select></label>'+
    '<label class="line">复盘名称<input id="sessionName" type="text" maxlength="60" placeholder="选填，如前高突破验证" style="text-align:left"></label>'+
    input('开始日期','start','','date')+input('结束日期','until','','date')+
    input('初始本金 USD','capital',10000)+input('杠杆 1 至 500','leverage',500)+input('每手往返佣金 USD','fee',0)+input('强平比例 %','stopout',50)+
    input('每手合约单位','contract')+input('波动系数','volatilityFactor')+
    '<small id="guidePreview" aria-live="polite"></small>'+costForm()+
    '<div id="conversion">'+input('报价货币兑美元汇率','conversionRate')+'</div>'+
    '<small id="range"></small><p class="muted">按北京时间选日期，含结束日。请按交易商规格核对每手合约单位。到期自动平仓。</p>',()=>{
      const symbol=$('asset').value,source=$('broker').value,feed=feedFor({source,symbol});
      const rows=feed.rows,start=hour($('start').value),until=hour($('until').value)+24;
      const spec=instrument(symbol,feed.spec);
      spec.unit=field('contract');
      if(!$('conversion').hidden)spec.rate=field('conversionRate');
      check(until>start && until<=hour(date(rows.at(-1)[0]).slice(0,10))+24,'请检查起止日期');
      const cost=readCost(),defaultQty=checkedQty(cost.maxLots);
      const volatilityFactor=field('volatilityFactor');
      guidePoints(volatilityFactor);
      activate(Replay.start(rows,{volatilityFactor,defaultQty,name:$('sessionName').value.trim(),symbol,source,spec,cost,start,until,capital:field('capital'),leverage:field('leverage'),fee:field('fee'),stopout:field('stopout')}));
    });
  $('asset').onchange=()=>{
    const feed=feedFor({source:$('broker').value,symbol:$('asset').value});
    const r=feed.rows,spec=instrument(feed.symbol,feed.spec);
    $('contract').value=spec.unit;
    $('conversion').hidden=spec.rate==='inverse'||(spec.rate===1&&feed.symbol.toUpperCase().endsWith('USD'));
    $('conversionRate').value=spec.rate==='inverse'?'':spec.rate??'';
    configure(feed,spec);
    $('error').textContent='';
    const first=date(r[0][0]+24).slice(0,10),last=date(r.at(-1)[0]).slice(0,10);
    for(const key of ['start','until']){$(key).min=first;$(key).max=last}
    const begin=new Date(hour(last)*3600000+8*3600000);
    begin.setUTCFullYear(begin.getUTCFullYear()-2);
    $('start').value=[first,begin.toISOString().slice(0,10)].sort().at(-1);
    $('until').value=last;
    $('range').textContent='MT4 · '+feed.timezone+' · 本地范围 '+date(r[0][0])+' 至 '+date(r.at(-1)[0]+1);
  };
  const broker=$('broker'),asset=$('asset');
  for(const source of new Set(FEEDS.map(f=>f.source)))broker.add(new Option(source,source));
  broker.onchange=()=>{
    const available=FEEDS.filter(f=>f.source===broker.value);
    asset.replaceChildren(...available.map(f=>new Option(displaySymbol(f.symbol),f.symbol)));
    const preferred=s?.symbol??available[0].symbol;
    asset.value=available.some(f=>f.symbol===preferred)?preferred:available[0].symbol;
    asset.onchange();
  };
  if(s)broker.value=s.source;
  broker.onchange();
}
$('new').onclick=create;
$('backup').onclick=()=>{
  if(!s)return;pause();const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(s).replaceAll('<','\\u003c').replaceAll('>','\\u003e')],{type:'application/json'}));
  a.download=s.symbol+'-'+id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
$('import').onchange=async e=>{
  pause();const file=e.target.files[0];if(!file)return;
  const text=await file.text();e.target.value='';
  attempt(()=>{
    check(!/[<>]/.test(text),'无效存档');
    const x=JSON.parse(text);
    check([1,4,24].includes(x.tf)&&x.curve.length===x.i-x.first+2,'存档不匹配');
    activate(new Replay(rowsFor(x),x));
  });
};
const px=v=>v==null?'—':v.toFixed(game.spec.digits);
function targetButtons(key){
  if(!key.endsWith('tp'))return '';
  return '<div id="'+key+'TargetButtons" class="lots targets" role="group" aria-label="按止损距离设置止盈">'+
    [0.5,1,1.5,2,3].map(n=>'<button type="button" data-multiple="'+n+'" disabled>'+n+'倍</button>').join('')+'</div>';
}
let following=true;
const proposed=()=>{
  if(!following)return field('limitPrice');
  const sl=field('sl'),tp=field('tp');
  return (sl!=null?sl>=game.ask():tp!=null&&tp<game.price)?game.price:game.ask();
};
$('livePrice').onclick=()=>{following=true;pickMode(null);risk()};
$('life').onchange=$('deadline').oninput=()=>{pause();risk()};
function validity(){
  const val=$('life').value;
  if(val==='custom')return Date.parse($('deadline').value+':00+08:00')/3600000;
  return Number(val)||val;
}
const actions=[...all('.actions button')];
function ticketOrder(btn,submit=false){
  const type=btn.dataset.type,price=field('limitPrice'),q=field('qty'),sl=field('sl'),tp=field('tp');
  check(!game.done,'复盘已结束');
  check(price>0,'请输入交易价或点击现价');
  for(const key of ['limitPrice','sl','tp']){
    const el=$(key);
    check(!el.validity.badInput && (el.value===''||Number(px(field(key)))===field(key)),
      '价格最多 '+game.spec.digits+' 位小数');
  }
  if(type){
    check(!following,'请先输入挂单价或从主图取价');
    const args=[type,q,price,sl,tp,validity()];
    if(submit)return game.place(...args);
    return game.validatePending(...args);
  }
  const dir=btn.id==='long'?1:-1;
  check(following||price===game.exit(-dir),'点击现价恢复市价交易');
  if(submit)return game.open(dir,q,sl,tp);
  game.validateMarket(dir,q,sl,tp);
}
function updateActions(){
  const price=field('limitPrice');
  let available=false,reason='',best=-1;
  for(const btn of actions){
    try{
      ticketOrder(btn);
      btn.disabled=false;available=true;
      btn.title=btn.textContent+' · '+px(btn.dataset.type?price:game.exit(btn.id==='long'?-1:1));
    }catch(err){
      btn.disabled=true;btn.title=err.message;
      // Prefer the error for the side implied by the stop and the selected price.
      const type=btn.dataset.type,dir=type?pendingTypes[type]:btn.id==='long'?1:-1;
      const ref=game.exit(-dir);
      const matches=type?!following&&(price-ref)*dir*(type.endsWith('Stop')?1:-1)>0:following||price===ref;
      const score=(matches?2:0)+(dir===Math.sign(proposed()-field('sl'))?1:0);
      if(score>best){best=score;reason=err.message}
    }
  }
  $('msg').textContent=available?'':reason;
}
for(const btn of actions)btn.onclick=()=>attempt(()=>{
  pause();selected=ticketOrder(btn,true);
  tab=btn.dataset.type?5:0;
  if(tab===5){panel.hidden=false;$('fold').textContent='收起'}else resetViews();
  following=true;$('sl').value=$('tp').value='';resetQty();pickMode(null);
  statusChanged();render();
});
function editPending(id,which,value){
  const p=s.pending.find(x=>x.id===id);
  if(!p)return;
  const get=k=>which===k?value:p[k];
  modal('修改 '+p.type+' #'+id,input('挂单价','newPrice',get('entry'))+input('手数','newQty',p.q)+
    input('止损','newSL',get('sl'))+input('止盈','newTP',get('tp'))+
    '<label class="line">到期 · 北京时间<input type="datetime-local" step="3600" id="newExpiry" value="'+(p.expires?date(p.expires).replace(' ','T'):'')+'"></label><small>到期时间留空表示撤销前有效</small>',()=>{
      const val=$('newExpiry').value;
      game.place(p.type,field('newQty'),field('newPrice'),field('newSL'),field('newTP'),val?Date.parse(val+':00+08:00')/3600000:'gtc',id);
      statusChanged();render();
    });
}
function updateTargets(order=null,prefix=order?'m':''){
  const stop=field(prefix+'sl'),entry=order?.entry??proposed();
  const dir=order?.dir??Math.sign(entry-stop);
  const base=order?'开仓价':following?'成交价':'交易价';
  for(const btn of all('#'+prefix+'tpTargetButtons button')){
    const ratio=Number(btn.dataset.multiple);
    const price=px(entry+(entry-stop)*ratio);
    const reason=!(entry>0)?'请先输入交易价':!(stop>0)?'请先设置止损':
      (entry-stop)*dir<=0||!dir?'止损须在'+base+'的亏损方向':
      !(Number(price)>0)||((order||following)&&(Number(price)-game.exit(dir))*dir<=0)?'目标价已越过现价或无效':'';
    btn.disabled=!!reason;
    btn.title=reason||'按'+base+'到止损的距离计算，止盈 '+price;
    btn.onclick=()=>{
      pause();pickMode(null);
      const tp=$(prefix+'tp');
      tp.value=price;
      tp.dispatchEvent(new Event('input',{bubbles:true}));
    };
  }
}
function limitField(key,label,value=null){
  return '<div class="line"><label for="'+key+'">'+label+'</label><small id="'+key+'Distance"></small></div>'+
    '<div class="lots" style="margin-bottom:6px"><button type="button" data-limit="'+key+'" data-step="-10">−10 点</button>'+
    '<input id="'+key+'" type="number" step="any" placeholder="可选" value="'+(value??'')+'">'+
    '<button type="button" data-limit="'+key+'" data-step="10">+10 点</button></div>'+targetButtons(key);
}
$('limits').innerHTML=limitField('sl','止损')+limitField('tp','止盈');
const point=()=>game.spec.point;
function distances(prefix=''){
  const dollars=point()===1&&game.spec.rate===1,unit=dollars?' 美元':' 点';
  for(const btn of all('[data-limit]')){
    const label=(Number(btn.dataset.step)<0?'−':'+')+(dollars?'$10':'10 点');
    if(btn.textContent!==label)btn.textContent=label;
  }
  for(const key of [prefix+'sl',prefix+'tp']){
    const el=$(key+'Distance'),value=field(key);
    const delta=Number(((value-Number(px(!prefix&&!following?field("limitPrice")??game.price:game.price)))/point()).toFixed(dollars?2:1));
    el.title=dollars?'报价与现价的差额，每次调整 10 美元':'每点 '+point()+'，按显示的现价计算';
    el.textContent=value==null?'—':delta===0?'距现价 0'+unit:
      (!prefix&&!following?'交易价':'现价')+(delta>0?'上方 ':'下方 ')+Math.abs(delta)+unit;
  }
}
document.addEventListener('click',e=>{
  const btn=e.target.closest('[data-limit]');
  if(!btn||!game)return;
  pause();pickMode(null);
  const key=btn.dataset.limit;
  $(key).value=px((field(key)??(!key.startsWith('m')&&!following?field('limitPrice')??game.price:game.price))+Number(btn.dataset.step)*point());
  $(key).dispatchEvent(new Event('input',{bubbles:true}));
});
function risk(){
  if(!game)return;
  if(following)$('limitPrice').value=px(game.price);
  $('livePrice').setAttribute('aria-pressed',String(following));
  $('livePrice').textContent=following?'跟随现价':'回到现价';
  $('deadline').hidden=$('life').value!=='custom';
  $('minDistance').textContent=game.cost.distance?'最小距离 '+px(game.tick*game.cost.distance):'';
  distances();updateTargets();updateActions();
  const p=proposed()??game.price,q=field('qty'),sl=field('sl'),tp=field('tp');
  const loss=sl?Math.abs(p-sl)*game.unit*game.rate(sl)+s.fee:0,win=tp?Math.abs(p-tp)*game.unit*game.rate(tp)-s.fee:0;
  const item=(k,v)=>'<div class="line"><small>'+k+'</small><b>'+v+'</b></div>';
  $('risk').innerHTML=item('新增保证金',money(game.margin(q,p)))+item('预计风险',sl?money(q*loss)+' · '+(100*q*loss/game.account().equity).toFixed(2)+'%':'—')+
    item('目标净收益',tp?money(q*win):'—')+item('盈亏比',loss&&tp?(win/loss).toFixed(2):'—');
}
for(const key of ['sl','tp','qty','limitPrice']){$(key).oninput=()=>{if(key==='limitPrice')following=false;risk()};$(key).onfocus=pause}
let picking=null,splitting=null;
$('splitTargets').innerHTML=targetButtons('stp');
function splitPanel(o){
  pause();pickMode(null);splitting=o;
  $('splitTicket').hidden=!o;
  $('regularTicket').hidden=!!o;
  for(const el of [document.querySelector('header'),$('bottom')])el.inert=!!o;
  $('splitTicket').parentElement.scrollTop=0;
  if(o){
    $('splitTitle').textContent='拆分 #'+o.id+' · '+o.q.toFixed(2)+' 手 · '+(o.dir>0?'多':'空')+' '+px(o.entry);
    $('splitOriginal').textContent='原止损 '+px(o.sl)+' · 原止盈 '+px(o.tp);
    $('ssl').value=o.sl??'';$('stp').value=o.tp??'';
    $('autoProtect').checked=false;$('autoProtect').disabled=o.tp==null;
    $('autoProtect').title=o.tp==null?'请先给原单设置止盈':'每小时结束检查，满足最小距离后生效';
    $('splitQty').max=(o.q-.01).toFixed(2);
    $('halfSplit').click();
  }
  draw();
}
function previewSplit(){
  const left=Math.round(splitting.q*100)-Math.round(field('splitQty')*100);
  $('splitLeft').textContent=left>0?'原单保留 '+(left/100).toFixed(2)+' 手':'原单至少保留 0.01 手';
  updateTargets(splitting,'s');draw();
}
$('halfSplit').onclick=()=>{
  $('splitQty').value=(Math.floor(Math.round(splitting.q*100)/2)/100).toFixed(2);
  previewSplit();
};
$('splitQty').oninput=previewSplit;
$('cancelSplit').onclick=()=>splitPanel(null);
$('confirmSplit').onclick=()=>attempt(()=>{
  const o=splitting;
  for(const key of ['ssl','stp']){
    const price=field(key);
    check(!$(key).validity.badInput&&(price===null||Number(px(price))===price),'价格最多 '+game.spec.digits+' 位小数');
  }
  selected=game.splitPosition(o.id,field('splitQty'),field('ssl'),field('stp'),$('autoProtect').checked);
  splitPanel(null);statusChanged();render();panel.scrollTop=0;
  notify('#'+o.id+' 已拆出新持仓 #'+selected);
});
function pickMode(key){
  picking=key;
  for(const k of ['ssl','stp'])$(k).classList.toggle('on',k===key);
  $('splitStatus').textContent=key?'点击主图或副图设置新'+(key==='ssl'?'止损':'止盈')+' · Esc 取消':'点击新止损或新止盈，再点主图或副图取价';
  for(const k of ['sl','tp','limitPrice']) $(k).classList.toggle('on',k===key);
  $('pickHint').textContent=key?'点击主图设置'+(key==='sl'?'止损':key==='tp'?'止盈':'交易价')+' · Esc 取消':'';
}
for(const key of ['ssl','stp','sl','tp','limitPrice']){
  if(key==='ssl'||key==='stp')$(key).oninput=previewSplit;
  $(key).onfocus=()=>{pause();pickMode(key)};
  $(key).onclick=()=>pickMode(key);
}
for(const event of ['pointerdown','focusin']){
  document.addEventListener(event,e=>{
    if(picking && e.target.id!==picking && e.target.id!=='chart' && e.target.id!=='subChart')pickMode(null);
  },true);
}
document.addEventListener('keydown',e=>{
  if(splitting&&!picking&&e.key==='Escape')return splitPanel(null);
  if(picking && e.key==='Escape') {$(picking).blur();pickMode(null)}
});
all('[data-q]').forEach(b=>b.onclick=()=>{pause();$('qty').value=(Math.max(1,Math.round(field('qty')*100)+Number(b.dataset.q))/100).toFixed(2);risk()});
function manage(key,close=false,which=null,value=null){
  const o=game.order(key);selected=key;draw();
  const details=(o.dir>0?'多':'空')+' · '+o.q.toFixed(2)+' 手 · 开仓 '+px(o.entry)+' · 现价 '+px(game.exit(o.dir));
  modal((close?'平仓':'修改')+' #'+key,'<small>'+details+'</small>'+
    (close?input('平仓手数','portion',o.q)+'<div class="row">'+[25,50,75,100].map(v=>'<button type="button" data-part="'+v+'">'+v+'%</button>').join('')+'</div>':
    limitField('msl','止损',which==='sl'?value:o.sl)+limitField('mtp','止盈',which==='tp'?value:o.tp)+
    '<button type="button" id="even">移至成本保本</button> <small>清空价格可取消</small>')+'<p id="estimate"></p>',()=>{
      if(close)game.close(key,field('portion'));else game.edit(key,field('msl'),field('mtp'));
      statusChanged();render()
    });
  const update=()=>{if(!close){distances('m');updateTargets(o)}$('estimate').textContent=close?'预计盈亏 '+money(game.profit(o,undefined,field('portion'))):
    ['msl','mtp'].map((k,i)=>(i?'止盈':'止损')+' '+(field(k)?money(game.profit(o,field(k))):'—')).join(' · ')};
  all('#fields input').forEach(x=>x.oninput=update);
  if(close)all('[data-part]').forEach(b=>b.onclick=()=>{$('portion').value=(Math.max(1,Math.floor(Math.round(o.q*100)*Number(b.dataset.part)/100))/100).toFixed(2);update()});
  else $('even').onclick=()=>{
    $('msl').value=game.breakEven(o);update();
  };
  update();
}
function advance(fast=false){
  if(!game||game.done)return pause();
  resetViews();let hit=false;
  const prevPending=s.pending.length;
  for(let k=0;k<(fast?100:1)&&!game.done&&!hit;k++)hit=game.step();
  if(prevPending>s.pending.length){
    const fill=s.events.slice().reverse().find(x=>x.kind==='开仓'&&x.type||['过期','保证金不足','到期撤单'].includes(x.kind));
    if(fill){notify('#'+fill.id+' '+fill.kind);if(fill.kind==='开仓'){selected=fill.id;tab=0}}
    if(!fast)pause();
  }
  if(hit||game.done){pause();if(hit){const t=s.history.at(-1);notify('#'+t.id+' '+t.reason+' '+money(t.pnl))}}
  statusChanged();render();
}
$('next').onclick=()=>{pause();advance()};
$('prev').onclick=()=>{
  pause();
  if(!game?.canBack)return;
  const before=s.events.length;
  game.back();
  resetViews();pickMode(null);
  statusChanged();render();
  if(before>s.events.length)notify('已回退，撤销 '+(before-s.events.length)+' 条后续订单记录');
};
function play(fast=false){
  if(timer&&!fast)return pause();pause();
  if(!game||game.done)return;
  $('play').textContent='Ⅱ 暂停';
  timer=setInterval(()=>advance(fast),fast?30:Number($('speed').value));
}
$('play').onclick=()=>play();$('fast').onclick=()=>play(true);$('speed').onchange=pause;
all('[data-t]').forEach(b=>b.onclick=()=>{if(!s||s.tf===Number(b.dataset.t))return;pause();s.tf=Number(b.dataset.t);resetViews();statusChanged();render()});
document.addEventListener('keydown',e=>{
  if(splitting)return;
  if(sessionList.matches(':popover-open')||e.target===$('sessions')&&['Enter','Space'].includes(e.code))return;
  if(s&&!$('dlg').open&&(e.ctrlKey||e.metaKey)&&e.code==='KeyS'){
    e.preventDefault();if(!e.repeat)$('manualSave').click();return;
  }
  if(!s||$('dlg').open||e.altKey||e.ctrlKey||e.metaKey||e.isComposing)return;
  if(e.shiftKey&&e.code==='Space'){
    e.preventDefault();if(!e.repeat)$('prev').click();return;
  }
  if(e.target.matches?.('input,select'))return;
  if(e.code==='Space'||e.code==='ArrowRight'){e.preventDefault();if(!e.repeat)$('next').click()}
  if(e.code==='ArrowLeft'){e.preventDefault();if(!e.repeat)$('prev').click()}
  if(e.code==='Enter'){e.preventDefault();if(!e.repeat)play()}
});

const panel=$('panel');
all('[data-tab]').forEach(b=>b.onclick=()=>{if(!s)return;tab=Number(b.dataset.tab);panel.hidden=false;$('fold').textContent='收起';render()});
$('fold').onclick=()=>{panel.hidden=!panel.hidden;$('fold').textContent=panel.hidden?'展开':'收起';if(s&&!panel.hidden)table()};
function table(){
  all('[data-tab]').forEach((b,i)=>b.classList.toggle('on',tab===+b.dataset.tab));
  all('[data-tab]')[0].textContent='当前持仓 ('+s.orders.length+')';
  document.querySelector('[data-tab="5"]').textContent='当前挂单 ('+s.pending.length+')';
  if(panel.hidden)return;
  if(tab===5){
    panel.innerHTML='<table><thead><tr>'+['订单','类型','手数','挂单价','现价','止损','止盈','到期（北京）','操作'].map(v=>'<th>'+v+'</th>').join('')+'</tr></thead><tbody>'+
      [...s.pending].reverse().map(p=>'<tr data-order="'+p.id+'" class="'+(selected===p.id?'active':'')+'">'+
      ['#'+p.id,p.type,p.q.toFixed(2),px(p.entry),px(game.exit(-p.dir)),px(p.sl),px(p.tp),p.expires?date(p.expires):'撤销前有效','<button data-edit>修改</button> <button class="down" data-remove>撤单</button>'].map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table>'+(s.pending.length?'':'<center class="muted">暂无挂单</center>');
    return;
  }
  if(tab===2){
    panel.innerHTML='<canvas id="curve"></canvas>';const [ctx,w,h]=canvas($('curve'));
    const lo=Math.min(...s.curve,s.capital),hi=Math.max(...s.curve,s.capital);
    ctx.strokeStyle='#255de2';ctx.fillStyle='#465670';
    ctx.fillText(money(hi),8,16);ctx.fillText(money(lo),8,h-8);
    s.curve.forEach((v,i)=>ctx.lineTo(92+(w-108)*i/Math.max(s.curve.length-1,1),12+(h-24)*(hi-v)/(hi-lo||1)));
    ctx.stroke();return;
  }
  if(tab===3){
    const r=game.stats(), pct=v=>(100*v).toFixed(2)+'%';
    const trades=s.history.concat(s.orders);
    const total=fn=>trades.reduce((v,o)=>v+fn(o),0);
    const swap=total(o=>o.swap||0),fees=total(o=>o.q*s.fee);
    const spread=total(o=>o.q*game.spread*game.unit*game.rate(o.entry));
    panel.innerHTML='<div id="stats">'+Object.entries({'已平订单':r.count,'胜率':r.count?pct(r.wins/r.count):'—',
    '净值收益率':pct(game.account().equity/s.capital-1),'小时最大回撤':pct(r.dd),'平均盈亏比':r.ratio?.toFixed(2)||'—','初始资金':money(s.capital),
    '估算点差（已含）':money(spread),'佣金':money(fees),'隔夜利息':money(swap),'净盈亏（含浮盈）':money(game.account().equity-s.capital)})
    .map(([k,v])=>'<div>'+k+'<b>'+v+'</b></div>').join('')+'</div><center class="muted">拆单按原订单全部平仓后合并统计 · 净值按每小时收盘计算 · 每手佣金 '+money(s.fee)+' · 点差 '+game.cost.spread+' Point · 多/空库存费 '+game.cost.long+' / '+game.cost.short+(game.cost.usd?' USD':' Point')+' · 强平线 '+s.stopout+'%</center>';return;
  }
  const list=tab===0?s.orders:tab===1?s.history:s.events;
  const titles=tab===0?'订单 开仓时间 方向 手数 开仓价 现价 止损 止盈 隔夜 净浮盈 操作':tab===1?'订单 开仓时间 方向 手数 开仓价 平仓时间 平仓价 隔夜 净盈亏 原因':'订单 时间 方向 手数 开仓价 止损 止盈 操作';
  const top=panel.scrollTop;
  panel.innerHTML='<table><thead><tr>'+titles.split(' ').map(v=>'<th>'+v+'</th>').join('')+'</tr></thead><tbody>'+
    [...list].reverse().map(o=>{
      const row=['#'+o.id+(o.parentId?' ← #'+Number(o.parentId):''),date(tab===4?o.at:o.opened),o.dir>0?'多':'空',o.q.toFixed(2),px(o.entry)];
      if(!tab)row.push(px(game.exit(o.dir)),px(o.sl),px(o.tp),money(o.swap||0),sign(game.profit(o)),'<button data-edit>修改</button> <button data-split '+(o.q<.02?'disabled title="至少需要 0.02 手"':'')+'>拆单</button> <button class="down" data-close>平仓</button>');
      if(tab===1)row.push(date(o.at),px(o.price),money(o.swap||0),sign(o.pnl),o.reason+(o.ambiguous?' · 同柱顺序不明':''));
      if(tab===4)row.push(px(o.sl),px(o.tp),o.kind+(o.type?' · '+o.type:'')+(o.kind==='隔夜'?' · 累计 '+money(o.swap):''));
      return '<tr data-order="'+o.id+'" class="'+(selected===o.id?'active':'')+'">'+row.map(v=>'<td>'+v+'</td>').join('')+'</tr>';
    }).join('')+'</tbody></table>'+(list.length?'':'<center class="muted" style="padding:26px">暂无记录</center>');
  panel.scrollTop=top;
}
panel.onclick=e=>{
  const tr=e.target.closest('tr[data-order]');if(!tr)return;
  const key=+tr.dataset.order;
  if(tab===5){
    pause();selected=key;
    if(e.target.closest('[data-remove]')){game.cancel(key);statusChanged();render();return}
    table();draw();
    if(e.target.closest('[data-edit]'))editPending(key);
    return;
  }
  if(tab!==0){tab=4;selected=key;table();draw();return}
  pause();selected=key;table();draw();
  if(e.target.closest('[data-split]'))return splitPanel(game.order(key));
  if(e.target.closest('button'))manage(key,e.target.hasAttribute('data-close'));
};
function render(){
  $('price').textContent='卖 '+px(game.price)+' / 买 '+px(game.ask());
  $('price').title='点差 '+game.cost.spread+' Point · 最小距离 '+game.cost.distance+' Point';
  $('askToggle').hidden=!game.spread;
  $('lev').textContent='1:'+s.leverage;
  $('progress').value=(s.i-s.first+1)/(s.end-s.first+1);
  $('pct').textContent=($('progress').value*100).toFixed(1)+'%';
  $('prev').disabled=!game.canBack;
  all('[data-t]').forEach(b=>b.classList.toggle('on',+b.dataset.t===s.tf));
  for(const k of ['next','play','fast'])$(k).disabled=game.done||(k==='fast'&&!s.orders.length);
  const a=game.account();
  $('account').innerHTML=['余额 '+money(s.balance),'净值 '+money(a.equity),'浮盈 '+money(a.floating),'占用保证金 '+money(a.margin),'可用 '+money(a.free),'保证金比例 '+(a.margin?a.level.toFixed(1)+'%':'—')].map(v=>'<span>'+v+'</span>').join('');
  if(tab===5)selected=s.pending.find(p=>p.id===selected)?.id??s.pending.at(-1)?.id;
  else if(!s.orders.some(o=>o.id===selected) &&
     !((tab===1||tab===4)&&s.history.some(o=>o.id===selected)))selected=s.orders.at(-1)?.id;
  risk();table();draw();
}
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
    const bars=candles(game.rows,s.i,tf,count+offset);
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
      if(key)lines.push({key,pos});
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
    const barAt=pos=>Math.min(view.length-1,Math.max(0,Math.floor(pos/stepWidth)));
    const i=hover?barAt(hover.x):view.length-1;
    if(hover&&!drag){
      line(x(i),0,x(i),base,'#93a2b5',[3,3]);line(0,hover.y,right,hover.y,'#93a2b5',[3,3]);
      ctx.fillStyle='#334564';ctx.fillText(px(fromY(hover.y)),right+4,hover.y-3);
    }
    if(!secondary && selected!=null){
      const trade=o??s.history.find(v=>v.id===selected);
      const index=trade?entryIndex(game.rows,trade.entryEnd??trade.opened,tf,view):-1;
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
    const pending=next?barStart(next,tf)===bars.at(-1)[0]:bars.at(-1)[0]+tf>game.time;
    const forming=t===bars.at(-1)[0]&&pending;
    if(secondary)$('phase').textContent=pending?'形成中':'已收盘';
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
divider($('orderSplit'),$('dock'),'--order-width',false,true,20,72);
new ResizeObserver(()=>{if(game&&tab===2&&!panel.hidden)table()}).observe(panel);
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
try{
  const last=localStorage.getItem('fx.last'), x=JSON.parse(localStorage.getItem(prefix+last));
  if(feedFor(x))activate(new Replay(rowsFor(x),x),last);else create();
}catch(err){notify(err.message);create()}
