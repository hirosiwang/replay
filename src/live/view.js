const amountFormat=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
function amount(value){
  const n=Number(value);
  return Number.isFinite(n)?amountFormat.format(Math.abs(n)<0.005?0:n):'—';
}
const displaySymbol=s=>s;
const date=t=>new Date(t*1000).toISOString().slice(0,16).replace('T',' ');
const px=v=>Number(v).toFixed(game.spec.digits);
const point=()=>game.spec.point;
const splitting=false;
function pause(){} // Shared chart has no playback in this mode.
let game,s,selected,tab='orders',requested='',tf=4,identity='',symbols='',lastTable='';
const types=['做多','做空','Buy Limit','Sell Limit','Buy Stop','Sell Stop'];
function cell(tag,text){
  const el=document.createElement(tag);
  el.textContent=text;
  return el;
}
function switchSymbol(name){
  resetTicket();requested=name;
  selected=null;
  resetViews();
  $('status').textContent='切换中…';
  $('status').className='';
}
$('symbols').onchange=e=>switchSymbol(e.target.value);
document.querySelectorAll('[data-t]').forEach(b=>b.onclick=()=>{
  tf=+b.dataset.t;
  document.querySelectorAll('[data-t]').forEach(x=>x.classList.toggle('on',x===b));
  if(s){s.tf=tf;resetViews();draw()}
});
$('factor').onchange=()=>{
  if(!game)return;
  const n=+$('factor').value;
  if(n<=0||!Number.isFinite(n*50))return void ($('factor').value=game.guideDistance/point()/50);
  localStorage.setItem('live.factor.'+s.symbol,n);
  game.guideDistance=guidePoints(n)*point();draw();
};
document.querySelectorAll('[data-list]').forEach(b=>b.onclick=()=>{
  if(busy)return;
  leaveEditor();tab=b.dataset.list;
  document.querySelectorAll('[data-list]').forEach(x=>x.classList.toggle('on',x===b));
  selected=null;lastTable='';
  if(game){table();draw()}
});
function order(row){
  const [id,symbol,type,q,opened,entry,sl,tp,closed,exit,pnl,swap,fee]=row;
  return {original:row.slice(0,8),id,symbol,type:types[type],q,opened:+opened,entry:+entry,sl:+sl,tp:+tp,closed:+closed,exit,pnl,swap,fee};
}
function table(){
  const list=s[tab],past=tab==='history';
  // Keep action buttons mounted between pointerdown and click as P/L changes.
  const signature=JSON.stringify([tab,selected,editing?.action,past?list:list.map(o=>o.original),canManage('close'),canManage('cancel'),live?.plan,live?.splitVersion,s.symbol]);
  if(signature===lastTable){
    if(!past)document.querySelectorAll('#panel tbody tr').forEach((tr,i)=>{
      const o=list[i];
      [o.pnl,o.swap,o.fee].forEach((v,k)=>tr.cells[tr.cells.length-3+k].textContent=amount(v));
    });
    return;
  }
  lastTable=signature;
  $('hint').textContent=past?'仅显示 MT4 已加载的账户历史':'全部品种 · 选中订单查看图表';
  for(const b of document.querySelectorAll('[data-list]')){
    b.textContent=b.textContent.split(' (')[0]+' ('+s[b.dataset.list].length+')';
  }
  const t=document.createElement('table');
  const head=t.createTHead().insertRow(),body=t.createTBody();
  for(const h of ['订单','品种','类型','手数','订单时间','价格','止损','止盈',...(past?['结束时间','结束价']:[]),'盈亏','隔夜费','佣金'])head.append(cell('th',h));
  for(const o of list){
    const tr=body.insertRow();
    tr.classList.toggle('active',selected===o.id);
    if(editing?.order.id===o.id)tr.classList.add('editing',editing.action==='split'?'part':'modify');
    for(const v of [o.id,o.symbol,o.type,o.q,date(o.opened),o.entry,o.sl||'—',o.tp||'—',...(past?[date(o.closed),o.exit]:[]),amount(o.pnl),amount(o.swap),amount(o.fee)])tr.append(cell('td',v));
    tr.onclick=()=>{
      if(busy||editing?.order.id===o.id)return;
      leaveEditor();
      if(o.symbol!==s.symbol){
        if(!Array.from($('symbols').options).some(x=>x.value===o.symbol)){
          $('hint').textContent='请先在 MT4 市场报价中显示该品种';return;
        }
        switchSymbol(o.symbol);
      }
      selected=selected===o.id?null:o.id;table();draw();
    };
  }
  if(!past){
    head.prepend(cell('th','操作'));
    list.forEach((o,i)=>{
      const td=cell('td','');
      const plan=planFor(o);
      const actions=tab==='orders'?['close',...(plan?['unsplit']:['modify','split'])]:['cancel','modify'];
      for(const action of actions){
        const b=cell('button',actionNames[action]);
        const different=o.symbol!==s.symbol;
        b.disabled=!canManage(action)||different;
        b.title=different?'先选中此行切换品种':blocked()?'请先核对 MT4 回报':!ready()?'请检查 MT4 交易权限':!armed?'请打开左上角的交易开关':!canManage(action)?'等待最新报价':'核对后提交';
        b.onclick=e=>{e.stopPropagation();startManage(action,o)};
        td.append(b);
      }
      if(plan)td.append(cell('small',planText(plan)));
      body.rows[i].prepend(td);
    });
  }
  $('panel').replaceChildren(list.length?t:cell('p','暂无记录'));
}
function update(data){
  const [login,server,mode,currency,balance,equity,profit,margin,free,lev]=data.account[0];
  const [sym,digits,bid,ask,stamp,tick,size,min,long,short,unit,step]=data.quote[0];
  const names=data.symbol.map(r=>r[0]);
  const account=server+'|'+login+'|'+mode;
  if(identity!==account){
    selected=null;game=null;lastTable='';
    lockTrading();identity=account;
  }
  if(requested && names.includes(requested) && sym!==requested)return;
  requested='';
  if(symbols!==JSON.stringify(names)){
    symbols=JSON.stringify(names);
    $('symbols').replaceChildren(...names.map(n=>new Option(n,n)));
  }
  $('symbols').disabled=$('factor').disabled=false;
  $('symbols').value=sym;
  if(!game||s.symbol!==sym){
    resetViews();
    $('factor').value=+localStorage.getItem('live.factor.'+sym)||defaultVolatility(sym);
  }
  const series={1:[],4:[],24:[],168:[]};
  for(const row of data.bar||[]){
    const [minutes,...bar]=row.map(Number),arr=series[minutes/60];
    if(arr.at(-1)?.[0]===bar[0])arr.pop();
    arr.push(bar);
  }
  const active=data.order||[];
  s={symbol:sym,source:server,tf,i:0,orders:active.filter(r=>+r[2]<2).map(order),
    pending:active.filter(r=>+r[2]>=2).map(order),history:(data.past||[]).map(order).sort((a,b)=>b.closed-a.closed)};
  const spec=instrument(sym,{digits:+digits});
  game={series,editOverlay,rows:[],spec,price:+bid,ask:()=>+ask,spread:ask-bid,tick:+tick,
    guideDistance:50*(+$('factor').value||defaultVolatility(sym))*spec.point};
  $('waiting').hidden=true;
  $('identity').textContent=server+' · '+(['模拟','竞赛','实盘'][mode]||'未知')+' #'+login;
  $('identity').className=mode==='2'?'real':'';
  $('status').className='online';
  $('status').textContent='● MT4 已连接';
  $('ticker').textContent=sym;
  $('stamp').textContent=+stamp?date(stamp)+' MT4':'暂无报价';
  $('bid').textContent=+bid?px(bid):'—';
  $('ask').textContent=+ask?px(ask):'—';
  $('details').replaceChildren(...['点差 '+(+tick?Math.round((ask-bid)/tick):'—')+' Point','每手合约 '+size,'最小手数 '+min,'手数步长 '+step,'多单隔夜 '+long,'空单隔夜 '+short,'计费 '+(['点','基础货币','年利率','保证金货币'][unit]||unit),'杠杆 1:'+lev].map(v=>cell('span',v)));
  $('account').replaceChildren(...[currency,'余额 '+amount(balance),'净值 '+amount(equity),'浮盈 '+amount(profit),'已用保证金 '+amount(margin),'可用 '+amount(free),'保证金比例 '+(+margin?(100*equity/margin).toFixed(2)+'%':'—')].map(v=>cell('span',v)));
  refreshTrade(data);table();draw();
}
function disconnected(reason){
  lockTrading();game=s=selected=null;identity=lastTable=symbols=requested='';
  $('identity').textContent='';
  $('status').textContent='● 未连接';$('status').className='';
  $('waiting').hidden=false;$('reason').textContent=reason;
  $('symbols').disabled=$('factor').disabled=true;
  $('symbols').replaceChildren(new Option('等待品种',''));
  $('account').textContent='只读模式 · 等待账户同步';
  $('panel').replaceChildren();resetViews();
  for(const id of ['mainTitle','subTitle','info','subInfo','phase','ticker','stamp','details','bid','ask'])$(id).replaceChildren();
  for(const id of ['chart','subChart'])$(id).width=0;
  for(const button of document.querySelectorAll('[data-list]'))button.textContent=button.textContent.split(' (')[0];
}
async function poll(){
  const target=requested;
  try{
    const r=await fetch('/snapshot?symbol='+encodeURIComponent(target),{headers:{'X-Zhuke':'view'},signal:AbortSignal.timeout(2500)});
    if(!r.ok)throw Error('HTTP '+r.status);
    const data=await r.json();
    if(target===requested){
      if(data.status){
        if(!(requested && data.status==='正在同步 MT4'))disconnected(data.status);
      }
      else update(data);
    }
  }catch(error){console.warn(error.message);disconnected('本地服务未响应，请检查「启动逐刻.command」窗口。')}
  setTimeout(poll,400);
}
poll();
