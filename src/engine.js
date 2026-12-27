'use strict';
const higherPeriod = tf => ({1:4,4:24,24:168})[tf];
// Hourly rows carry MT4 opening timestamps for H4, D1 and W1.
const periodIndex={1:0,4:5,24:6,168:7};
const barStart=(row,tf)=>row[periodIndex[tf]];
// Orders fill at the close of the hour stamped opened - 1.
function entryIndex(rows,opened,tf,view){
  const hour=opened-1;
  let lo=0,hi=rows.length;
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2);
    if(rows[mid][0]<hour)lo=mid+1;
    else hi=mid;
  }
  if(rows[lo]?.[0]!==hour)return -1;
  const start=barStart(rows[lo],tf);
  return view.findIndex(bar=>bar[0]===start);
}
function candles(rows, at, tf, count) {
  const result = [];
  for (let i=at; i>=0; i--) {
    const [hour,o,h,l,c] = rows[i], t = barStart(rows[i],tf);
    const last = result.at(-1);
    if (last && last[0]===t) {
      last[1]=o; last[2]=Math.max(last[2],h); last[3]=Math.min(last[3],l);
    } else {
      if (result.length===count) break;
      result.push([t,o,h,l,c]);
    }
  }
  const history=rows.history?.[tf];
  if(history && history.at(-1)[0]===result.at(-1)?.[0]){
    // H1 starts mid-period. Use its MT4 bar only after advancing past it.
    if(result.length>1)result[result.length-1]=history.at(-1);
    for(let i=history.length-2;i>=0 && result.length<count;i--)result.push(history[i]);
  }
  return result.reverse();
}
function check(ok,msg) { if (!ok) throw Error(msg); }
function lots(q) {
  check(Number.isFinite(q) && q>=0.01 && Math.abs(q*100-Math.round(q*100))<1e-7,'手数最小 0.01，按 0.01 递增');
}
function instrument(symbol, overrides={}){
  const code=symbol.toUpperCase().split(/[.#_-]/)[0];
  const pair=/^[A-Z]{6}$/.test(code);
  const quote=pair?code.slice(3):'USD', base=code.slice(0,3);
  const gold=base==='XAU',yen=quote==='JPY';
  return {
    digits:gold?2:yen?3:pair?5:2,
    point:gold||!pair?1:yen?0.01:.0001,
    unit:gold?100:base==='XAG'?5000:pair?100000:1,
    rate:quote==='USD'?1:base==='USD'?'inverse':null,
    ...overrides
  };
}
const NY=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',hourCycle:'h23'});
function rollover(t){
  // 17:00 New York, including US daylight saving. UTC weekday is the same.
  if(![21,22].includes(t%24)||Number(NY.format(t*3600000))!==17)return 0;
  const day=new Date(t*3600000).getUTCDay();
  return day===6?0:day;
}
const pendingTypes={'Buy Stop':1,'Sell Stop':-1,'Buy Limit':1,'Sell Limit':-1};
const zeroCosts={spread:0,distance:0,long:0,short:0,triple:3,usd:false,maxLots:null};
function defaultVolatility(symbol){
  const code=symbol.toUpperCase().split(/[.#_-]/)[0];
  return ({EURUSD:1,XAUUSD:1.2,GBPUSD:1.18,USDJPY:1.62,USDCHF:0.84})[code]??1;
}
function guidePoints(factor){
  check(Number.isFinite(factor)&&factor>0&&Number.isFinite(50*factor),'波动系数必须大于 0');
  return 50*factor;
}
class Replay {
  constructor(rows, state) {
    this.rows=rows; this.s=state;
    state.pending??=[];
    this.cost=state.cost={...zeroCosts,...state.cost};
    const {spread,distance,long,short,triple}=this.cost;
    check([spread,distance,long,short].every(Number.isFinite)&&spread>=0&&distance>=0&&
      [0,1,2,3,4,5].includes(triple),'请检查点差、最小距离和隔夜参数');
    const spec=instrument(state.symbol,state.spec);
    check([spec.unit,spec.point].every(n=>Number.isFinite(n)&&n>0)&&
      Number.isInteger(spec.digits)&&spec.digits>=0&&spec.digits<=10&&
      (spec.rate==='inverse'||(Number.isFinite(spec.rate)&&spec.rate>0)),'请核对合约参数和美元换算率');
    this.spec=state.spec=spec;
    this.unit=spec.unit;
    // Old sessions used a fixed 50-point guide.
    state.volatilityFactor??=1;
    this.guideDistance=guidePoints(state.volatilityFactor)*spec.point;
    check(rows[state.i]?.[0]===state.hour && rows[state.end]?.[0]===state.last,'数据区间已变化，请新建复盘');
  }
  static start(rows,options) {
    const {start,until,capital,leverage,fee,stopout}=options;
    const first=rows.findIndex(r=>r[0]>=start), end=rows.findLastIndex(r=>r[0]<until);
    check(first>0 && end>=first,'日期超出范围或没有可回放的行情');
    check(capital>0 && leverage>=1 && leverage<=500 && fee>=0 && stopout>=0 &&
      [capital,leverage,fee,stopout].every(Number.isFinite),'检查本金、杠杆、成本及强平比例');
    return new Replay(rows,{volatilityFactor:defaultVolatility(options.symbol),...options,first,end,last:rows[end][0],i:first-1,hour:rows[first-1][0],
      balance:capital,orders:[],history:[],events:[],curve:[capital],seq:0,tf:4});
  }
  get price(){return this.rows[this.s.i][4]}
  get time(){return this.s.hour+1}
  get done(){return this.s.i>=this.s.end}
  order(id){const o=this.s.orders.find(x=>x.id===id);check(o,'订单已关闭');return o}
  rate(price){return this.spec.rate==='inverse'?1/price:this.spec.rate}
  margin(q,price=this.price){return q*this.unit*price*this.rate(price)/this.s.leverage}
  get tick(){return 10**(-this.spec.digits)}
  get spread(){return this.cost.spread*this.tick}
  ask(bid=this.price){return this.spread?+(bid+this.spread).toFixed(this.spec.digits):bid}
  exit(dir,bid=this.price){return dir>0?bid:this.ask(bid)}
  profit(o,price=this.exit(o.dir),q=o.q){
    return ((price-o.entry)*this.unit*o.dir*this.rate(price)-this.s.fee+(o.swap||0)/o.q)*q;
  }
  account(p=this.price){
    let floating=0,margin=0;
    for(const o of this.s.orders){
      floating+=this.profit(o,this.exit(o.dir,p));
      margin+=this.margin(o.q,p);
    }
    const equity=this.s.balance+floating;
    return {floating,equity,margin,free:equity-margin,level:margin?100*equity/margin:Infinity};
  }
  distance(delta,label){
    check(delta>0 && delta+this.tick*1e-5>=this.cost.distance*this.tick,
      label+'方向不符或过近，最小距离 '+this.cost.distance+' Point');
  }
  validate(dir,sl,tp,ref=this.exit(dir)){
    check([1,-1].includes(dir),'方向错误');
    for(const v of [sl,tp]) check(v===null || Number.isFinite(v)&&v>0,'价格必须为正数');
    if(sl!==null)this.distance((ref-sl)*dir,'止损');
    if(tp!==null)this.distance((tp-ref)*dir,'止盈');
  }
  checkSize(q){
    lots(q);
    check(!this.cost.maxLots||q<=this.cost.maxLots,'单笔最多 '+this.cost.maxLots+' 手');
  }
  affordable(q,bid){
    const a=this.account(bid), margin=this.margin(q,bid);
    const cost=q*(this.s.fee+this.spread*this.unit*this.rate(bid));
    return a.free>=margin+cost && (a.equity-cost)*100>(a.margin+margin)*this.s.stopout;
  }
  log(o,kind,at=this.time){
    this.s.events.push({...o,at,kind,bar:this.s.i});
    this.s.curve[this.s.curve.length-1]=this.account().equity;
  }
  validateMarket(dir,q,sl,tp){
    check(!this.done,'复盘已经结束');this.checkSize(q);this.validate(dir,sl,tp);
    check(this.affordable(q,this.price),'可用保证金不足或达到强平线');
  }
  open(dir,q,sl=null,tp=null){
    this.validateMarket(dir,q,sl,tp);
    const o={id:++this.s.seq,dir,q,entry:this.exit(-dir),opened:this.time,sl,tp};
    this.s.orders.push(o);this.log(o,'开仓');return o.id;
  }
  expiry(term){
    if(term==='gtc')return null;
    const {i,tf}=this.s;
    if(term==='day')return barStart(this.rows[i+1],24)+24;
    if([1,3,6].includes(term)){
      let j=i+1;
      for(let n=0;n<term;n++){
        const start=barStart(this.rows[j],tf);
        while(j<this.s.end&&barStart(this.rows[j+1],tf)===start)j++;
        if(n===term-1||j===this.s.end)return this.rows[j][0]+1;
        j++;
      }
    }
    check(Number.isInteger(term)&&term>this.time,'到期时间须晚于复盘时间');
    return term;
  }
  validatePending(type,q,entry,sl,tp,term){
    check(!this.done,'复盘已经结束');
    const dir=pendingTypes[type],stop=type.endsWith('Stop');
    this.checkSize(q);
    check(Number.isFinite(entry)&&entry>0,'请输入挂单价');
    this.distance((entry-this.exit(-dir))*dir*(stop?1:-1),'挂单');
    this.validate(dir,sl,tp,entry);
    return this.expiry(term);
  }
  place(type,q,entry,sl=null,tp=null,term='gtc',id=null){
    const expires=this.validatePending(type,q,entry,sl,tp,term);
    const dir=pendingTypes[type];
    const old=this.s.pending.find(x=>x.id===id);
    check(id===null||old,'挂单已失效');
    const p={id:old?.id??++this.s.seq,type,dir,q,entry,sl,tp,expires,placed:old?.placed??this.time};
    if(old)Object.assign(old,p);else this.s.pending.push(p);
    this.log(p,old?'改挂单':'挂单');
    return p.id;
  }
  cancel(id,kind='撤单',at=this.time){
    const list=this.s.pending,i=list.findIndex(x=>x.id===id);
    check(i>=0,'挂单已失效');
    this.log(list.splice(i,1)[0],kind,at);
  }
  settle(from,to,bid){
    const {long,short,triple,usd}=this.cost;
    if(!long&&!short||!this.s.orders.length)return;
    for(let t=from+1;t<=to;t++){
      const day=rollover(t);
      if(!day)continue;
      for(const o of this.s.orders){
        const delta=(o.dir>0?long:short)*o.q*(day===triple?3:1)*(usd?1:this.tick*this.unit*this.rate(bid));
        if(!delta)continue;
        o.swap=(o.swap||0)+delta;
        this.log(o,'隔夜',t);
      }
    }
  }
  expire(at){
    for(const p of [...this.s.pending])if(p.expires!==null&&p.expires<=at)this.cancel(p.id,'过期',p.expires);
  }
  match(hour,open,high,low,close){
    for(const p of [...this.s.pending]){
      const {dir,q,type,entry,id,sl,tp}=p;
      const stop=type.endsWith('Stop'),side=stop?dir:-dir;
      const triggered=v=>(this.exit(-dir,v)-entry)*side>=0;
      if(!triggered(side>0?high:low))continue;
      const gap=triggered(open),price=gap?this.exit(-dir,open):entry;
      const bid=gap?open:price-(dir>0?this.spread:0);
      if(!this.affordable(q,bid)){this.cancel(id,'保证金不足',gap?hour:hour+1);continue}
      this.s.pending.splice(this.s.pending.indexOf(p),1);
      const o={id,dir,q,entry:price,sl,tp,type,requested:entry,opened:gap?hour:hour+1,entryEnd:hour+1};
      this.s.orders.push(o);
      this.log(o,'开仓',gap?hour:hour+1);
      this.checkExit(o,hour,bid,high,low,close,gap?null:stop?'stop':'limit');
    }
  }
  checkExit(o,hour,open,high,low,close,fill=null){
    const {dir,id,q,sl,tp}=o;
    const stop=p=>sl!==null&&(this.exit(dir,p)-sl)*dir<=0;
    const take=p=>tp!==null&&(this.exit(dir,p)-tp)*dir>=0;
    if(stop(open)||take(open)){
      this.close(id,q,this.exit(dir,open),stop(open)?'跳空止损':'跳空止盈',fill?hour+1:hour);
      return;
    }
    const loss=stop(dir>0?low:high),win=take(dir>0?high:low);
    // H1 cannot order the two extremes. A limit's favorable extreme may predate its fill.
    if((loss&&win)||(fill==='stop'&&loss&&!stop(close))||(fill==='limit'&&win&&!take(close))){
      o.ambiguous=true;this.log(o,'同柱顺序不明');
    }
    if(loss)this.close(id,q,sl,win?'同柱止损优先':'止损');
    else if(win&&(fill!=='limit'||take(close)))this.close(id,q,tp,'止盈');
  }
  splitPosition(id,q,sl,tp,auto=false){
    const o=this.order(id);
    lots(q);
    const left=Math.round(o.q*100)-Math.round(q*100);
    check(left>=1,'拆分后原单至少保留 0.01 手');
    check(!auto||o.tp!=null,'自动保本需要原单设置止盈');
    // Inherited levels may now be closer than the minimum edit distance.
    this.validate(o.dir,sl===o.sl?null:sl,tp===o.tp?null:tp);
    const child={...o,id:++this.s.seq,parentId:id,rootId:o.rootId??id,q,sl,tp};
    if(auto)child.protectAfter=id;
    else delete child.protectAfter;
    if(o.swap){
      child.swap=o.swap*q/o.q;
      o.swap-=child.swap;
    }
    o.q=left/100;
    this.s.orders.push(child);
    this.log(o,'拆单保留');
    this.log(child,'拆单新增');
    return child.id;
  }
  breakEven(o){
    const cost=o.dir*(this.s.fee-(o.swap||0)/o.q)/this.unit;
    const price=this.spec.rate==='inverse'?o.entry/(1-cost):o.entry+cost/this.spec.rate;
    return +price.toFixed(this.spec.digits);
  }
  protectSplits(){
    for(const o of this.s.orders){
      if(!o.protectAfter||this.s.orders.some(p=>p.id===o.protectAfter))continue;
      const parent=this.s.history.findLast(t=>t.id===o.protectAfter);
      if(!parent?.reason.endsWith('止盈'))continue;
      const stop=this.breakEven(o);
      if(o.sl===null||(stop-o.sl)*o.dir>0){
        const delta=(this.exit(o.dir)-stop)*o.dir;
        if(!(stop>0&&delta>0&&delta+this.tick*1e-5>=this.cost.distance*this.tick))continue;
        o.sl=stop;
      }
      delete o.protectAfter;
      this.log(o,'保本保护');
    }
  }
  edit(id,sl,tp){
    const o=this.order(id);this.validate(o.dir,sl,tp);
    Object.assign(o,{sl,tp});this.log(o,'修改');
  }
  close(id,q,price=undefined,reason='手动',at=this.time){
    const s=this.s,o=this.order(id);lots(q);check(q<=o.q,'超过持仓手数');
    price??=this.exit(o.dir);
    const pnl=this.profit(o,price,q);
    const trade={...o,q,price,reason,at,pnl};
    if(o.swap){
      trade.swap=o.swap*q/o.q;
      o.swap-=trade.swap;
    }
    s.history.push(trade);s.balance+=pnl;
    o.q=Math.round((o.q-q)*100)/100;
    if(!o.q) s.orders.splice(s.orders.indexOf(o),1);
    this.log(trade,reason,at);
  }
  get canBack(){return this.s.i>=this.s.first}
  back(){
    if(!this.canBack)return false;
    const s=this.s, group=barStart(this.rows[s.i],s.tf);
    let i=s.i;
    while(i>=s.first && barStart(this.rows[i],s.tf)===group)i--;
    const partial=s.partialSteps?.[s.i];
    if(partial?.tf===s.tf)i=partial.from;
    const hour=this.rows[i][0];
    // Older saves have timestamps only. A gap exit belongs to the opening bar.
    const events=s.events.filter(e=>e.bar!=null ? e.bar<=i :
      e.at<=hour+1 && !(e.at===hour+1 && e.kind.startsWith('跳空')));
    const live=new Map(),waiting=new Map();
    let balance=s.capital,seq=0,closed=0;
    for(const e of events){
      const {kind,at,bar,...order}=e;
      seq=Math.max(seq,e.id);
      if(kind==='挂单'||kind==='改挂单')waiting.set(e.id,order);
      else if(['撤单','过期','保证金不足','到期撤单'].includes(kind))waiting.delete(e.id);
      else if(['开仓','修改','隔夜','同柱顺序不明','拆单保留','拆单新增','保本保护'].includes(kind)){
        waiting.delete(e.id);
        live.set(e.id,order);
      }else{
        const o=live.get(e.id);
        if(e.swap)o.swap-=e.swap;
        o.q=Math.round((o.q-e.q)*100)/100;
        if(!o.q)live.delete(e.id);
        balance+=e.pnl;closed++;
      }
    }
    Object.assign(s,{i,hour,events,balance,seq,orders:[...live.values()],pending:[...waiting.values()]});
    s.history.length=closed;
    s.curve.length=i-s.first+2;
    for(const k of Object.keys(s.partialSteps||{}))if(+k>i)delete s.partialSteps[k];
    return true;
  }
  step(){
    const s=this.s;
    if(this.done)return;
    const target=barStart(this.rows[s.i+1],s.tf), previous=s.history.length,from=s.i;
    do {
      const [hour,open,high,low,close]=this.rows[++s.i];
      const prior=this.time;
      s.hour=hour;s.curve.push(s.balance);
      this.settle(prior,hour,this.rows[s.i-1][4]);
      this.expire(hour);
      for(const o of [...s.orders])this.checkExit(o,hour,open,high,low,close);
      this.match(hour,open,high,low,close);
      this.expire(hour+1);
      this.settle(hour,hour+1,close);
      this.protectSplits();
      if(this.account().level<=s.stopout)
        for(const o of [...s.orders]) this.close(o.id,o.q,undefined,'小时收盘强平');
      s.curve[s.curve.length-1]=this.account().equity;
    } while(!this.done && barStart(this.rows[s.i+1],s.tf)===target);
    if(barStart(this.rows[from],s.tf)===target)
      (s.partialSteps??={})[s.i]={tf:s.tf,from};
    if(this.done){
      for(const p of [...s.pending])this.cancel(p.id,'到期撤单');
      for(const o of [...s.orders])this.close(o.id,o.q,undefined,'到期平仓');
    }
    return s.history.length>previous;
  }
  stats(){
    const s=this.s, trades=new Map();
    for(const t of s.history){
      const root=t.rootId??t.id;
      trades.set(root,(trades.get(root)||0)+t.pnl);
    }
    for(const o of s.orders)trades.delete(o.rootId??o.id);
    const all=[...trades.values()],wins=all.filter(p=>p>0),loss=all.filter(p=>p<0);
    const sum=a=>a.reduce((v,x)=>v+x,0);
    let peak=s.capital,dd=0;
    for(const v of s.curve){peak=Math.max(peak,v);dd=Math.max(dd,(peak-v)/peak)}
    return {count:all.length,wins:wins.length,dd,ratio:loss.length&&wins.length?
      -sum(wins)*loss.length/sum(loss)/wins.length:null};
  }
}
if(typeof module!=='undefined')module.exports={Replay,candles,higherPeriod,entryIndex};
