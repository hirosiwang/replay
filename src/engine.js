'use strict';
const higherPeriod = tf => ({1:4,4:24,24:168})[tf];
// Hourly rows carry MT4 opening timestamps for H4, D1 and W1.
const periodIndex={1:0,4:5,24:6,168:7};
const barStart=(row,tf)=>row[periodIndex[tf]];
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
class Replay {
  constructor(rows, state) {
    this.rows=rows; this.s=state;
    const spec=instrument(state.symbol,state.spec);
    check([spec.unit,spec.point].every(n=>Number.isFinite(n)&&n>0)&&
      Number.isInteger(spec.digits)&&spec.digits>=0&&spec.digits<=10&&
      (spec.rate==='inverse'||(Number.isFinite(spec.rate)&&spec.rate>0)),'请核对合约参数和美元换算率');
    this.spec=state.spec=spec;
    this.unit=spec.unit;
    check(rows[state.i]?.[0]===state.hour && rows[state.end]?.[0]===state.last,'数据区间已变化，请新建复盘');
  }
  static start(rows,options) {
    const {start,until,capital,leverage,fee,stopout}=options;
    const first=rows.findIndex(r=>r[0]>=start), end=rows.findLastIndex(r=>r[0]<until);
    check(first>0 && end>=first,'日期超出范围或没有可回放的行情');
    check(capital>0 && leverage>=1 && leverage<=500 && fee>=0 && stopout>=0 &&
      [capital,leverage,fee,stopout].every(Number.isFinite),'检查本金、杠杆、成本及强平比例');
    return new Replay(rows,{...options,first,end,last:rows[end][0],i:first-1,hour:rows[first-1][0],
      balance:capital,orders:[],history:[],events:[],curve:[capital],seq:0,tf:4});
  }
  get price(){return this.rows[this.s.i][4]}
  get time(){return this.s.hour+1}
  get done(){return this.s.i>=this.s.end}
  order(id){const o=this.s.orders.find(x=>x.id===id);check(o,'订单已关闭');return o}
  rate(price){return this.spec.rate==='inverse'?1/price:this.spec.rate}
  margin(q,price=this.price){return q*this.unit*price*this.rate(price)/this.s.leverage}
  profit(o,price=this.price,q=o.q){
    return ((price-o.entry)*this.unit*o.dir*this.rate(price)-this.s.fee)*q;
  }
  account(p=this.price){
    let floating=0,margin=0;
    for(const o of this.s.orders){
      floating+=this.profit(o,p);
      margin+=this.margin(o.q,p);
    }
    const equity=this.s.balance+floating;
    return {floating,equity,margin,free:equity-margin,level:margin?100*equity/margin:Infinity};
  }
  validate(dir,sl,tp){
    check([1,-1].includes(dir),'方向错误');
    for(const v of [sl,tp]) check(v===null || Number.isFinite(v)&&v>0,'价格必须为正数');
    check(sl===null || (this.price-sl)*dir>0,'止损须在现价的亏损方向');
    check(tp===null || (tp-this.price)*dir>0,'止盈须在现价的盈利方向');
  }
  log(o,kind,at=this.time){
    this.s.events.push({...o,at,kind,bar:this.s.i});
    this.s.curve[this.s.curve.length-1]=this.account().equity;
  }
  open(dir,q,sl=null,tp=null){
    check(!this.done,'复盘已经结束');lots(q);this.validate(dir,sl,tp);
    const s=this.s, a=this.account(), extra=this.margin(q);
    check(a.free>=extra+q*s.fee && (a.equity-q*s.fee)*100>(a.margin+extra)*s.stopout,'可用保证金不足或达到强平线');
    const o={id:++s.seq,dir,q,entry:this.price,opened:this.time,sl,tp};
    s.orders.push(o);this.log(o,'开仓');return o.id;
  }
  edit(id,sl,tp){
    const o=this.order(id);this.validate(o.dir,sl,tp);
    Object.assign(o,{sl,tp});this.log(o,'修改');
  }
  close(id,q,price=this.price,reason='手动',at=this.time){
    const s=this.s,o=this.order(id);lots(q);check(q<=o.q,'超过持仓手数');
    const pnl=this.profit(o,price,q);
    const trade={...o,q,price,reason,at,pnl};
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
    const live=new Map();
    let balance=s.capital,seq=0,closed=0;
    for(const e of events){
      const {kind,at,bar,...order}=e;
      if(kind==='开仓'||kind==='修改'){
        live.set(e.id,order);seq=Math.max(seq,e.id);
      }else{
        const o=live.get(e.id);
        o.q=Math.round((o.q-e.q)*100)/100;
        if(!o.q)live.delete(e.id);
        balance+=e.pnl;closed++;
      }
    }
    Object.assign(s,{i,hour,events,balance,seq,orders:[...live.values()]});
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
      s.hour=hour;s.curve.push(s.balance);
      for(const o of [...s.orders]){
        const long=o.dir===1;
        const crossed=(p,v,d)=>v!==null && (p-v)*d>=0;
        const stop=p=>crossed(p,o.sl,-o.dir), take=p=>crossed(p,o.tp,o.dir);
        if(stop(open)||take(open)) this.close(o.id,o.q,open,stop(open)?'跳空止损':'跳空止盈',hour);
        else if(stop(long?low:high)) this.close(o.id,o.q,o.sl,take(long?high:low)?'同柱止损优先':'止损');
        else if(take(long?high:low)) this.close(o.id,o.q,o.tp,'止盈');
      }
      if(this.account().level<=s.stopout)
        for(const o of [...s.orders]) this.close(o.id,o.q,close,'小时收盘强平');
      s.curve[s.curve.length-1]=this.account().equity;
    } while(!this.done && barStart(this.rows[s.i+1],s.tf)===target);
    if(barStart(this.rows[from],s.tf)===target)
      (s.partialSteps??={})[s.i]={tf:s.tf,from};
    if(this.done) for(const o of [...s.orders])this.close(o.id,o.q,this.price,'到期平仓');
    return s.history.length>previous;
  }
  stats(){
    const s=this.s, trades=new Map();
    for(const t of s.history)trades.set(t.id,(trades.get(t.id)||0)+t.pnl);
    for(const o of s.orders)trades.delete(o.id);
    const all=[...trades.values()],wins=all.filter(p=>p>0),loss=all.filter(p=>p<0);
    const sum=a=>a.reduce((v,x)=>v+x,0);
    let peak=s.capital,dd=0;
    for(const v of s.curve){peak=Math.max(peak,v);dd=Math.max(dd,(peak-v)/peak)}
    return {count:all.length,wins:wins.length,dd,ratio:loss.length&&wins.length?
      -sum(wins)*loss.length/sum(loss)/wins.length:null};
  }
}
if(typeof module!=='undefined')module.exports={Replay,candles,higherPeriod};
