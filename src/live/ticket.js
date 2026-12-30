// An empty entry price means market. A picked/typed price means pending.
let picking=null,following=true,live=null,armed=false,busy=false,lastSeen=0,epoch=0;
const dialog=$('review'),submit=$('submitTrade');
const tradeTypes=['做多','做空','Buy Limit','Sell Limit','Buy Stop','Sell Stop'];
const actionNames={open:'下单',close:'平仓',cancel:'撤单',modify:'修改',split:'拆单',unsplit:'取消拆单'};
const message=text=>$('tradeInfo').textContent=text;
const current=()=>live?.execution?.[0]||[];
const ready=()=>current()[0]==='1'&&!requested&&performance.now()-lastSeen<3000;
const blocked=()=>!!live?.receipt&&!['ok','error'].includes(live.receipt.state);
const canManage=action=>!!(armed&&ready()&&!busy&&!blocked()&&(['cancel','unsplit'].includes(action)||current()[3]==='1'));

const planFor=o=>live?.plan?.find(p=>p[0]===o.id);
const planText=p=>p[4]==='0'?'EA 分批 '+p[1]+' 手 · 止损 '+(+p[2]||'—')+' · 止盈 '+(+p[3]||'—'):'拆单暂停 · 错误 '+p[4]+'，请核对 MT4';
// Edit against a frozen MT4 order. Quotes and floating P/L may change independently.
let editing=null;
function leaveEditor(){
  if(!editing)return;
  editing=null;
  $('liveEstimate').hidden=true;
  pickMode(null);
  $('ticket').dataset.mode='open';
  $('modeLabel').textContent='新建交易';
  $('editor').hidden=true;
  $('ticket').scrollTop=0;
  if(dialog.open)dialog.close();
}
function currentOrder(){
  if(!editing||!live||!s)return false;
  const o=editing.order;
  const row=[...s.orders,...s.pending].find(v=>v.id===o.id);
  return s.symbol===o.symbol&&row&&!planFor(o)&&row.original.every((v,i)=>v===o.original[i]);
}
function editOverlay(mark){
  if(!editing||selected!==editing.order.id)return;
  const {order:o,action}=editing;
  const name=action==='split'?'拆单':'预览';
  for(const [id,old,col,label] of [['editSL',o.sl,'#d44451','止损'],['editTP',o.tp,'#008572','止盈'],['editPrice',o.entry,'#7741bb','挂单']]){
    const value=+$(id).value;
    if(!$(id).disabled&&value>0&&value!==old)mark(value,col,name+label);
  }
}
function halfQty(){
  const step=+live.quote[0][11];
  $('partQty').value=Number((Math.floor(+editing.order.q/step/2+1e-8)*step).toFixed(8));
}
function createTargets(group,output){
  for(const multiple of [0.5,1,1.5,2,3]){
    const btn=document.createElement('button');
    btn.type='button';
    btn.dataset.multiple=multiple;
    btn.textContent=multiple+'倍';
    btn.disabled=true;
    btn.onclick=()=>{
      if(btn.disabled||group.hidden)return;
      pickMode(null);
      output.value=btn.value;
      output.dispatchEvent(new Event('input',{bubbles:true}));
    };
    group.append(btn);
  }
}
createTargets($('editTargets'),$('editTP'));
createTargets($('pendingTargets'),$('takeProfit'));

const points=v=>Math.round(v/game.tick);
function updatePendingTargets(){
  const group=$('pendingTargets');
  group.hidden=!live||!game||$('limitPrice').value==='';
  if(group.hidden)return;
  const entry=points(+$('limitPrice').value);
  const stop=points(+$('stopLoss').value);
  updateTargets(group,$('takeProfit'),entry,stop,Math.sign(entry-stop),entry);
}
function updateEditTargets(o,split){
  const kind=+o.original[2],dir=kind%2===0?1:-1;
  // Work in MT4 points so half-point rounding is stable at every quote precision.
  const entry=points(kind<2?o.entry:+$('editPrice').value);
  const stop=points(split&&$('editSL').value===''?o.sl:+$('editSL').value);
  const base=kind>=2?entry:points(dir>0?game.price:game.ask());
  updateTargets($('editTargets'),$('editTP'),entry,stop,dir,base,split?o.tp:0);
}
function updateTargets(group,output,entry,stop,dir,base,wholeTP=0){
  const gap=+current()[2];
  for(const btn of group.querySelectorAll('button')){
    const target=Math.round(entry+(entry-stop)*Number(btn.dataset.multiple));
    const distance=(target-base)*dir;
    const reason=!(entry>0)?'请先输入挂单价':
      !(stop>0)?'请先设置止损':
      (entry-stop)*dir<=0?'止损须在入场价的亏损方向':
      target<=0||distance<=0||distance<gap?'目标已越过现价或不足最小距离':
      wholeTP&&(target-points(wholeTP))*dir>=0?'拆单止盈须比整单止盈更近':'';
    btn.disabled=busy||!!reason;
    btn.value=reason?'':px(target*game.tick);
    btn.title=reason||'止盈 '+btn.value;
    btn.setAttribute('aria-pressed',String(!reason&&+output.value===+btn.value));
  }
}
function editorState(){
  if(!editing)return;
  const {order:o,action}=editing,split=action==='split';
  updateEditTargets(o,split);
  updateEstimate();
  const qty=+$('partQty').value;
  const left=Number((o.q-qty).toFixed(8));
  const invalid=split&&(!qty||left<+live.quote[0][7]||!$('partQty').validity.valid);
  $('checkEdit').disabled=busy||!canManage(action)||invalid||!currentOrder();
  $('checkEdit').textContent='核对'+actionNames[action];
  $('editNote').textContent=split?(invalid?'请按手数步长拆分，两部分均需达到最小手数。':
    '剩余 '+left+' 手 · EA 到价部分平仓，整单保护价仍有效。'):'清空止损或止盈将删除对应保护价。';
  if(!busy){
    const field={editSL:'止损',editTP:'止盈',editPrice:'挂单价'}[picking];
    message(editing.error||(!canManage(action)?'等待交易权限和最新报价':field?'正在选取'+field+' · 单击主图或副图取价，Esc 取消':'点击价格框后可在主图或副图取价'));
  }
}
function openEditor(action,o){
  if(editing?.action===action&&editing.order.id===o.id)return;
  leaveEditor();pickMode(null);
  const split=action==='split',pending=+o.original[2]>=2;
  const min=+live.quote[0][7],step=+live.quote[0][11];
  if(split&&(live.splitVersion?.[0]?.[0]!=='1'||+o.q<2*min-1e-9)){
    show('无法拆单',live.splitVersion?.[0]?.[0]!=='1'?'请升级并重新加载支持拆单的 EA。':'两部分均需至少 '+min+' 手。','返回',()=>dialog.close());
    submit.hidden=true;return;
  }
  editing={action,order:o,error:''};
  selected=o.id;
  $('ticket').dataset.mode=action;
  $('ticket').querySelector('details').open=false;
  $('modeLabel').textContent=split?'拆分持仓':pending?'修改挂单':'修改持仓';
  $('editor').hidden=false;
  $('editContext').textContent='#'+o.id+' · '+o.type+' '+o.q+' 手 · '+(pending?'挂单 ':'开仓 ')+px(o.entry)+
    ' · 原止损 '+(o.sl?px(o.sl):'—')+' · 原止盈 '+(o.tp?px(o.tp):'—');
  $('priceLine').hidden=!pending;
  $('editPrice').disabled=!pending;
  $('editPrice').value=px(o.entry);
  $('partLine').hidden=!split;
  if(split){
    Object.assign($('partQty'),{min,step,max:Number((o.q-min).toFixed(8))});
    halfQty();
  }
  $('editSL').value=o.sl?px(o.sl):'';
  $('editTP').value=o.tp?px(o.tp):'';
  $('editSL').placeholder=$('editTP').placeholder=split?'沿用整单':'未设置';
  $('ticket').scrollTop=0;
  editorState();buttons();table();draw();
}
$('partHalf').onclick=()=>{pickMode(null);halfQty();$('partQty').dispatchEvent(new Event('input',{bubbles:true}))};
$('editor').oninput=()=>{editing.error='';editorState();draw()};
$('leaveEditor').onclick=()=>{
  leaveEditor();selected=null;
  renderTrade();
  table();draw();
};
async function reviewEdit(){
  if(!currentOrder()||!ready()||blocked())throw Error('订单或权限已发生变化，请重新核对');
  const {action,order:o}=editing;
  const req=draft(+o.original[2],action,o);
  if(action==='split')req.qty=numeric('partQty');
  if(req.kind>=2)req.price=numeric('editPrice');
  req.sl=numeric('editSL');req.tp=numeric('editTP');
  await preview(req);
}
$('checkEdit').onclick=async()=>{
  if(!editing||!canManage(editing.action))return;
  pickMode(null);
  const target=editing;
  busy=true;editorState();table();
  try{await reviewEdit()}
  catch(err){if(editing===target)editing.error=err.message}
  finally{busy=false;editorState();if(game)table()}
};

function pickMode(id){
  picking=id;
  for(const el of document.querySelectorAll('#tradeForm input,#editFields input'))el.classList.toggle('on',id===el.id);
}
function renderSwitch(){
  const toggle=$('unlock');
  toggle.disabled=!armed&&(!ready()||busy||blocked());
  toggle.textContent=armed?'交易 · 开':'交易 · 关';
  toggle.setAttribute('aria-checked',String(armed));
  toggle.classList.toggle('armed',armed);
}
function lockTrading(snapshot=null){
  armed=false;
  resetTicket(snapshot);
}
function resetTicket(snapshot=null){
  leaveEditor();
  epoch++;live=snapshot;pickMode(null);
  if(dialog.open)dialog.close();
  renderSwitch();
  for(const b of $('tradeButtons').children)b.disabled=true;
  for(const id of ['limitPrice','stopLoss','takeProfit'])$(id).value='';
  $('liveEstimate').hidden=true;
  $('pendingTargets').hidden=true;
  $('volume').value='0.02';$('ack').hidden=true;
}
function numeric(id){
  const el=$(id);
  if(!el.validity.valid)throw Error('请检查输入的数字');
  return el.value||'0';
}
function draft(kind,action='open',o=null){
  const [sym,,bid,ask]=live.quote[0];
  const price=action==='close'?(kind===0?bid:ask):o?String(o.entry):kind<2?(kind===0?ask:bid):numeric('limitPrice');
  return {action,kind,symbol:sym,account:live.account[0].slice(0,3),ticket:o?.id||'0',
    qty:o?.q||numeric('volume'),price,original:o?.original,
    sl:o?String(o.sl):numeric('stopLoss'),tp:o?String(o.tp):numeric('takeProfit')};
}
function valid(kind){
  if(editing||!canManage('open')||($('limitPrice').value!=='' )!==(kind>=2))return false;
  try{
    const {price,qty,sl,tp}=draft(kind);
    const q=live.quote[0],buy=kind%2===0,dir=buy?1:-1;
    const gap=+current()[2]*game.tick;
    const enough=d=>d>0&&d+game.tick*.0001>=gap;
    if(+qty<+q[7]||+qty>+current()[1]||Math.abs(qty/q[11]-Math.round(qty/q[11]))>1e-7||+price<=0)return false;
    const base=kind>=2?+price:buy?game.price:game.ask();
    if(kind>=2&&!enough((price-(buy?game.ask():game.price))*dir*(kind>=4?1:-1)))return false;
    return (!+sl||enough((base-sl)*dir))&&(!+tp||enough((tp-base)*dir));
  }catch{return false}
}
// MT4 contract size is per lot. Convert quote P/L at each hypothetical exit.
function updateEstimate(){
  const panel=$('liveEstimate');
  panel.hidden=true;
  if(!game||!live||blocked())return;
  const o=editing?.order,split=editing?.action==='split';
  const [symbol,,bid,ask,,,size,min,,,,step]=live.quote[0];
  const currency=live.account[0][3];
  const pair=/^([A-Z]{3})([A-Z]{3})(?:[.#_-].*)?$/.exec(symbol.toUpperCase());
  const qty=split?+$('partQty').value:o?+o.q:+$('volume').value;
  const slField=$(o?'editSL':'stopLoss'),tpField=$(o?'editTP':'takeProfit');
  const sl=split&&slField.value===''?o.sl:+slField.value;
  const tp=split&&tpField.value===''?o.tp:+tpField.value;
  if(!sl&&!tp)return;
  const kind=o?+o.original[2]:null;
  const market=!o&&$('limitPrice').value==='';
  const price=o?(kind<2?o.entry:+$('editPrice').value):+$('limitPrice').value;
  // The form has no separate buy/sell selector. Infer direction from the levels.
  const dir=o?(kind%2===0?1:-1):market?
    (sl?(sl<+bid?1:sl>+ask?-1:0):(tp>+bid?1:-1)):
    Math.sign(sl?price-sl:tp-price);
  const entry=market?+(dir>0?ask:bid):price;
  const base=market?+(dir>0?bid:ask):entry;
  const valid=dir&&entry>0&&size>0&&qty>=+min&&qty>0&&
    Math.abs(qty/step-Math.round(qty/step))<1e-7&&
    (!split||qty<=o.q-min+1e-9)&&slField.validity.valid&&tpField.validity.valid&&
    (o||$('limitPrice').validity.valid)&&
    (o&&kind<2||(!sl||(base-sl)*dir>0)&&(!tp||(tp-base)*dir>0));
  const convertible=pair&&(currency===pair[2]||currency===pair[1]);
  function showAmount(id,exit){
    const value=valid&&convertible&&exit>0?
      (exit-entry)*dir*size*qty/(currency===pair[1]?exit:1):NaN;
    const label=$(id);
    label.textContent=(value>=0.005?'+':'')+amount(value);
    label.className=value>=0.005?'gain':value<=-0.005?'loss':'';
    return value;
  }
  const loss=showAmount('slAmount',sl),win=showAmount('tpAmount',tp);
  $('estimateSide').textContent=!convertible?'缺少换算数据':!valid?'请核对价格和手数':
    (split?'拆出 '+qty+' 手':dir>0?'做多':'做空')+' · 预估 '+currency;
  $('estimateRatio').textContent=loss<0&&win>0?'盈亏比 '+(win/-loss).toFixed(2):'';
  panel.hidden=false;
}
function buttons(){
  if(!editing)updateEstimate();
  updatePendingTargets();
  Array.from($('tradeButtons').children).forEach((b,i)=>b.disabled=!valid(i));
}
let receiptKey='',receiptUntil=0;
function refreshTrade(data){
  if(live&&live.quote[0][0]!==data.quote[0][0])resetTicket();
  lastSeen=performance.now();
  live=data;
  renderTrade();
}
function renderTrade(){
  const data=live;
  if(!data){renderSwitch();return}

  if(!ready()&&armed)lockTrading(data);
  renderSwitch();
  const receipt=data.receipt;
  const key=receipt?receipt.id+':'+receipt.state:'';
  if(key!==receiptKey){
    receiptKey=key;
    receiptUntil=performance.now()+5000;
  }
  if(editing){
    if(currentOrder()&&!blocked()){editorState();buttons();return}
    epoch++;leaveEditor();selected=null;
    if(!blocked()){message('原订单已发生变化，已退出编辑。');return}
  }
  $('ack').hidden=receipt?.state!=='unknown';
  if(receipt&&(blocked()||(ready()&&!picking&&performance.now()<receiptUntil))){
    message(receipt.label+' · '+receipt.message);
  }
  else if(!busy){
    if(!data.execution)message('当前 EA 仅支持看盘，请升级并加载新版 ZhukeBridge。');
    else if(!ready())message('只读 · 检查 EA 参数 EnableExecution、允许实时交易和自动交易。');
    else if(!armed)message('只读 · 请打开左上角的交易开关。');
    else if(current()[3]!=='1')message('等待该品种最新报价，可撤销挂单。');
    else if(picking)message('点击主图或副图取价，Esc 取消。');
    else message('最小距离 '+current()[2]+' Point · '+($('limitPrice').value?'指定价挂单':'市价成交'));
  }
  buttons();
}
async function post(op,payload){
  const r=await fetch('/'+op,{method:'POST',headers:{'Content-Type':'application/json','X-Zhuke':bridgeToken},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(4000)});
  if(!r.ok)throw Error('服务已变化，请刷新页面并核对 MT4');
  const result=await r.json();
  if(result.error)throw Error(result.error);
  return result;
}
function show(title,text,label,run,edit=''){
  $('reviewTitle').textContent=title;
  $('summary').textContent=text;
  $('editVolume').hidden=edit!=='close';
  submit.textContent=label;submit.disabled=false;
  const generation=epoch;
  submit.onclick=async()=>{
    if(busy||generation!==epoch)return;
    submit.disabled=busy=true;buttons();
    try{await run()}
    catch(err){
      if(epoch===generation){
        submit.hidden=true;
        $('summary').textContent=err.message+'。若已提交，请先在 MT4 核对。';
      }
    }finally{busy=false;renderSwitch();buttons();if(game)table()}
  };
  submit.hidden=false;
  if(!dialog.open)dialog.showModal();
  $('back').focus();
}
$('back').onclick=()=>{if(!busy)dialog.close()};
dialog.oncancel=e=>{if(busy)e.preventDefault()};
$('unlock').onclick=()=>{
  if(armed){
    lockTrading(live);
  }else{
    if(!ready()||busy||blocked())return;
    armed=true;
  }
  renderTrade();
  if(game){table();draw()}
};
async function preview(req){
  if(!armed||!ready()||blocked())throw Error('状态已变化，请重新核对');
  const generation=epoch;
  const {id,fields}=await post('preview',req);
  if(generation!==epoch||!armed||(['modify','split'].includes(req.action)&&!currentOrder()))return;
  const [login,server,mode,sym,action,kind,ticket,qty,price,sl,tp]=fields;
  const text=[server+' · '+['模拟','竞赛','实盘'][mode]+' #'+login,
      sym+' · '+tradeTypes[kind]+' · '+qty+' 手'+(ticket==='0'?'':' · #'+ticket)];
  if(['modify','split'].includes(action)){
    const original=req.original;
    text.push('原止损 '+(+original[6]||'无')+' · 原止盈 '+(+original[7]||'无'));
  }
  if(action==='split')text.push('拆出 '+qty+' 手，剩余 '+Number((+req.original[3]-qty).toFixed(8))+' 手。到价由 EA 部分平仓，整单保护价继续生效。MT4 需在线；重启或卸载 EA 会取消计划。');
  if(action==='unsplit')text.push('只删除 EA 分批计划，不平仓。');
  if(action==='close'&&req.plan)text.push('手动平仓成交后取消该拆单计划。');
  if(!['cancel','unsplit'].includes(action)){
    if(action==='close'||(kind<2&&action==='open'))text.push('参考价 '+price+' · 偏差参数 10 Point，实际成交价可能不同');
    else text.push((kind<2?'开仓价 ':'挂单价 ')+price);
    if(action!=='close'){
      const empty=action==='split'?'沿用整单':'无';
      text.push('止损 '+(+sl?sl:empty)+' · 止盈 '+(+tp?tp:empty));
    }
    if(action==='open'&&kind>=2)text.push('有效期至成交或撤销');
  }
  text.push('确认有效期 15 秒');
  show(actionNames[action]+'确认',text.join('\n'),(mode==='2'?'实盘':'')+'确认'+actionNames[action],async()=>{
    if(!armed||!ready()||blocked())throw Error('交易不可用，请重新核对');
    try{
      await post('confirm',{id});
      if(generation!==epoch)return;
      resetTicket();
      message('请等待 MT4 回报，勿重复提交');
    }catch(error){
      if(generation!==epoch)return;
      resetTicket();
      show('请先核对 MT4',error.message+'。请检查订单，勿重复提交。','返回',()=>dialog.close());
      submit.hidden=true;
    }
  });
}
function startManage(action,o){
  if(!canManage(action)||o.symbol!==s.symbol)return;
  if(action==='modify'||action==='split')return openEditor(action,o);
  leaveEditor();pickMode(null);table();draw();
  const req=draft(+o.original[2],action,o);
  req.plan=planFor(o);
  $('reduce').value=o.q;
  const note=req.plan?'\n'+planText(req.plan):'';
  show(actionNames[action],o.symbol+' #'+o.id+' · '+o.type+' '+o.q+' 手'+note,'核对',async()=>{
    if(action==='close'){
      req.qty=numeric('reduce');
      req.price=px(req.kind===0?game.price:game.ask());
    }
    await preview(req);
  },action);
}
$('ack').onclick=()=>{
  const receipt=live.receipt;
  show('核对 MT4',receipt.label+'\n'+receipt.message+'\n请确认已检查持仓、挂单和历史订单。此操作只清除回报，不会撤单。','已核对',async()=>{
    await post('ack',{id:receipt.id});dialog.close();
  });
};
for(const id of ['limitPrice','stopLoss','takeProfit','editSL','editTP','editPrice']){
  $(id).onfocus=$(id).onclick=()=>{pickMode(id);editorState()};
}
$('partQty').onfocus=$('volume').onfocus=()=>{pickMode(null);editorState()};
$('market').onclick=()=>{$('limitPrice').value='';pickMode(null);buttons()};
$('tradeForm').oninput=buttons;
document.addEventListener('keydown',e=>{if(e.key==='Escape'){pickMode(null);editorState()}});
tradeTypes.forEach((name,i)=>{
  const button=document.createElement('button');
  button.textContent=name;button.disabled=true;
  button.onclick=async()=>{
    if(!valid(i))return;
    pickMode(null);
    const req=draft(i);
    busy=true;buttons();
    try{await preview(req)}
    catch(err){show('未提交',err.message,'返回',()=>dialog.close());submit.hidden=true}
    finally{busy=false;buttons();if(game)table()}
  };
  $('tradeButtons').append(button);
});
