'use strict';
const assert=require('node:assert/strict');
const {Replay}=require('../src/engine');
const near=(x,y)=>assert(Math.abs(x-y)<1e-7,x+' != '+y);
const utc=t=>Date.parse(t+'Z')/3600000;
const winter=utc('2025-01-08T21:00');
function game(cost={},bars=[],start=winter,symbol='XAUUSD'){
  const rows=[start-1,start,start+1,start+2,start+3].map((t,i)=>[t,...(bars[i]||[100,100,100,100]),t-t%4,t-t%24,0]);
  const g=Replay.start(rows,{symbol,start,until:start+4,capital:10000,leverage:500,fee:0,stopout:50,cost});
  g.s.tf=1;return g;
}
{
  const g=game({spread:26,distance:50,maxLots:40});
  near(g.ask(),100.26);
  assert.throws(()=>g.open(1,41));
  assert.throws(()=>g.open(1,.01,99.51));
  assert.throws(()=>g.place('Buy Stop',.01,100.75));
  g.place('Buy Stop',.01,100.76,100.26);
  g.open(1,.01,99.5);g.open(-1,.01,100.76);
  near(g.account().floating,-.52);
  g.close(3,.01);near(g.s.history[0].price,100.26);
}
for(const t of [winter,utc('2025-07-09T20:00')]){
  const g=game({long:-50.847,short:25.922},[],t);
  g.open(1,.02);g.open(-1,.01);
  const before=structuredClone(g.s);g.step();
  near(g.order(1).swap,-3.05082);near(g.order(2).swap,.77766);
  g.close(1,.01);near(g.s.history[0].swap,-1.52541);
  near(g.account().equity,10000-3.05082+.77766);
  const after=structuredClone(g.s);
  g.step();g.back();assert.deepEqual(g.s,after);
  g.back();assert.deepEqual(g.s,before);
}
{
  const g=game({short:-15.32},[],winter,'USDJPY');
  g.open(-1,.01);g.step();near(g.order(1).swap,-.4596);
}
for(const [type,entry] of [['Buy Stop',101],['Sell Stop',99],['Buy Limit',99],['Sell Limit',101]]){
  const g=game({},[null,[100,102,98,100]]);
  const id=g.place(type,.01,entry);
  const before=structuredClone(g.s);
  g.step();near(g.order(id).entry,entry);
  const saved=new Replay(g.rows,structuredClone(g.s));
  saved.back();assert.deepEqual(saved.s,before);
  saved.cancel(id);saved.step();assert(!saved.s.orders.length);
}
{
  const g=game({spread:26},[null,[100,101,99,100]]);
  g.place('Buy Stop',.01,101.26,99.5,105);
  g.place('Sell Stop',.01,97,null,null,1);
  g.place('Buy Limit',.01,99.5,null,100.8);
  g.step();assert.equal(g.s.history[0].reason,'止损');
  assert(g.s.history[0].ambiguous);assert(g.order(3).ambiguous);
  assert(!g.s.pending.length);assert.equal(g.s.events.at(-1).kind,'过期');
}
{
  const g=game({spread:26},[null,[103,104,102,103]]);
  g.place('Buy Stop',.01,101);g.place('Sell Limit',.01,102);
  g.step();near(g.order(1).entry,103.26);near(g.order(2).entry,103);
  assert.equal(g.order(1).opened,winter);assert.equal(g.order(1).entryEnd,winter+1);
}
{
  const g=game({},[null,[100,101,99,100]]);
  g.place('Buy Stop',10000,101);g.step();
  assert.equal(g.s.events.at(-1).kind,'保证金不足');
}
{
  const g=game({short:1,long:-1,usd:true},[],utc('2025-01-10T20:00'));
  g.open(1,.01);g.rows[1][0]+=72;g.step();
  near(g.order(1).swap,-.01);
}
{
  const g=game({spread:26},[null,[100,100.74,99,100]]);
  g.open(-1,.01,101);
  g.step();near(g.s.history[0].price,101);
}
{
  const g=game();
  g.place('Sell Limit',.01,101,null,null,1);
  g.s.tf=4;g.step();assert.equal(g.s.events.at(-1).at,winter+1);
  assert.equal(g.s.events.at(-1).kind,'过期');
}
{
  const g=game({spread:26,distance:50});
  const before=structuredClone(g.s);
  g.validateMarket(1,.01,99,102);
  assert.throws(()=>g.validateMarket(-1,.01,99,102));
  for(const [type,entry,sl,tp] of [
    ['Buy Stop',101,100,102],['Buy Limit',99,98,100],
    ['Sell Stop',99,100,98],['Sell Limit',101,102,100]
  ]){
    g.validatePending(type,.01,entry,sl,tp,'gtc');
    assert.throws(()=>g.validatePending(type,.01,entry,tp,sl,'gtc'));
    assert.throws(()=>g.validatePending(type,.01,100.1,null,null,'gtc'));
  }
  assert.deepEqual(g.s,before);
}
console.log('Spread, swap, pending orders and rewind passed');
