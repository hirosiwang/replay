const assert=require('node:assert/strict');
const {Replay,candles,higherPeriod,entryIndex}=require('../src/engine');
const fs=require('node:fs');
const fixture=[[0,100,100,100,100],[1,100,101,99,100],[2,100,104,96,102],[3,90,91,87,89],[4,89,92,85,90]].map(row=>[...row,row[0]<4?0:4,0,0]);
{
  const hours=candles(fixture,4,1,5);
  assert.equal(entryIndex(fixture,4,1,hours),3);
  assert.equal(entryIndex(fixture,4,1,hours.slice(4)),-1);
  assert.equal(entryIndex(fixture,4,1,hours.slice(0,3)),-1);
  assert.equal(entryIndex(fixture,4,4,candles(fixture,4,4,2)),0);
  assert.equal(entryIndex(fixture,4,24,candles(fixture,4,24,1)),0);
}
function start(options={}){
  return Replay.start(fixture,{symbol:'XAUUSD',start:1,until:5,capital:10000,leverage:500,fee:0,stopout:50,...options});
}
{
  for(const [symbol,factor,distance] of [
    ['XAUUSD',1.2,60],['EURUSD',1,.005],['GBPUSD.s',1.18,.0059],
    ['USDJPY',1.62,.81],['USDCHF',.84,.0042],['AUDUSD',1,.005]
  ]){
    const g=start({symbol});
    assert.equal(g.s.volatilityFactor,factor);
    assert(Math.abs(g.guideDistance-distance)<1e-10);
  }
  const state=JSON.parse(JSON.stringify(start({volatilityFactor:1.5}).s));
  assert.equal(new Replay(fixture,state).guideDistance,75);
  delete state.volatilityFactor;
  assert.equal(new Replay(fixture,state).guideDistance,50);
  for(const volatilityFactor of [0,-1,Infinity])assert.throws(()=>start({volatilityFactor}),/波动系数/);
}
{
  const g=start();g.s.tf=1;
  const a=g.open(1,.1,95,110),b=g.open(-1,.02);
  g.step();g.edit(a,97,103);
  assert.deepEqual(candles(fixture,g.s.i,24,10),[[0,100,101,99,100]]);
  assert.throws(()=>g.close(a,.11));
  g.step();assert.equal(g.s.history[0].reason,'同柱止损优先');
  assert.equal(g.s.balance,9970);
  assert.equal(g.order(b).q,.02);
  g.close(b,.01);assert.equal(g.s.balance,9968);assert.equal(g.order(b).q,.01);
  assert.equal(g.stats().count,1);
  const saved=new Replay(fixture,JSON.parse(JSON.stringify(g.s)));
  saved.edit(b,105,95);saved.step();
  assert.equal(saved.s.history.at(-1).reason,'跳空止盈');
  assert.equal(saved.s.balance,9978);assert.equal(saved.stats().count,2);
  assert.equal(g.s.balance,9968);
}
{
  const g=start({fee:10});
  assert.throws(()=>g.open(1,.001));assert.throws(()=>g.open(1,10000));
  assert.throws(()=>g.open(-1,1,90));assert.throws(()=>start({leverage:501}));
  g.open(1,.01,95);g.step();
  assert.equal(g.s.i,3);assert.equal(g.s.history[0].price,90);
  assert.equal(g.s.balance,9989.9);
  g.open(-1,.1);g.step();assert(g.done);assert.equal(g.s.orders.length,0);
  assert.equal(g.s.history.at(-1).reason,'到期平仓');
}
{
 const g=start({capital:100});g.open(1,1);g.step();
 assert.equal(g.s.history[0].reason,'小时收盘强平');
}
{
  const g=start();g.s.tf=1;
  assert.equal(g.back(),false);
  const id=g.open(1,.1,95);
  g.step();g.close(id,.02);g.edit(id,97,null);
  const prior=structuredClone(g.s);
  g.step();g.open(-1,.01);
  assert(g.back());assert.deepEqual(g.s,prior);
  g.s.tf=4;g.step();
  const restored=new Replay(fixture,JSON.parse(JSON.stringify(g.s)));
  restored.back();assert.equal(restored.s.i,1);
  assert.equal(restored.order(id).q,.08);
  restored.back();assert.equal(restored.order(id).q,.1);
  assert.equal(restored.order(id).sl,95);
}
{
  const g=start();g.s.tf=1;g.open(1,.01,95);
  g.step();g.step();g.step();
  for(const e of g.s.events)delete e.bar;
  g.back();assert.equal(g.s.orders.length,1);assert.equal(g.s.balance,10000);
  g.edit(1,null,null);g.step();g.step();assert(g.done);
  g.back();assert(!g.done);assert.equal(g.s.orders.length,1);
}
{
  const g=start({symbol:'USDJPY'});
  assert.equal(g.margin(1),200);
  assert.equal(g.profit({entry:99,dir:1,q:1},100),1000);
  assert.throws(()=>start({symbol:'EURJPY'}));
  const cross=start({symbol:'EURJPY',spec:{rate:0.006}});
  assert.equal(cross.profit({entry:99,dir:1,q:1},100),600);
}
console.log('Engine checks passed');
if(!fs.existsSync(__dirname+'/../replay.html')){
  console.log('未构建 replay.html，跳过本地行情测试');
  process.exit(0);
}
const html=fs.readFileSync(__dirname+'/../replay.html','utf8');
const feeds=JSON.parse(html.split('const FEEDS=')[1].split(';\n')[0]);
assert(feeds.length);
for(const {symbol,source,rows,history,spec} of feeds){
  rows.history=history;
  if(rows.length<=200)continue;
  const opts={symbol,source,spec:{rate:1,...spec},start:rows[200][0],until:rows.at(-1)[0]+1,capital:10000,leverage:500,fee:0,stopout:50};
  for(const tf of [1,4,24]){
    const g=Replay.start(rows,opts);g.s.tf=tf;
    g.open(1,.01);
    let weekends=0;
    while(!g.done){
      const i=g.s.i;
      g.step();
      if(rows[i+1][0]-rows[i][0]>40)weekends++;
      const k={1:0,4:5,24:6}[tf];
      assert.equal(rows[i+1][k],rows[g.s.i][k]);
      assert.notEqual(rows[g.s.i+1]?.[k],rows[g.s.i][k]);
      const big=higherPeriod(tf),bar=candles(rows,g.s.i,big,1)[0];
      const seen=rows.slice(Math.max(0,g.s.i-big),g.s.i+1).filter(r=>r[0]>=bar[0]);
      assert.deepEqual(bar.slice(1),[seen[0][1],Math.max(...seen.map(r=>r[2])),Math.min(...seen.map(r=>r[3])),g.price]);
    }
    assert.equal(weekends,rows.slice(200).filter((r,i)=>r[0]-rows[199+i][0]>40).length);
    const restored=new Replay(rows,JSON.parse(JSON.stringify(g.s)));
    assert(restored.back());restored.step();assert.deepEqual(restored.s,g.s);
    console.log(symbol,source,tf,'passed',weekends,'weekend gaps');
  }
}

{
  const g=start({fee:2,cost:{long:-1,spread:10}});g.s.tf=1;
  const id=g.open(1,.04,95,103);
  g.order(id).swap=-1.2;g.log(g.order(id),'隔夜');
  const before=g.account();
  assert.throws(()=>g.splitPosition(id,.04,95,107));
  assert.throws(()=>g.splitPosition(id,.01,101,107));
  assert.equal(g.s.seq,1);
  const child=g.splitPosition(id,.02,96,107);
  assert.equal(g.order(child).swap,-.6);
  assert.equal(g.order(id).swap,-.6);
  assert.equal(g.order(child).entry,g.order(id).entry);
  assert.deepEqual(g.account(),before);
  const snapshot=structuredClone(g.s);
  g.step();g.back();assert.deepEqual(g.s,snapshot);
  const other=g.splitPosition(child,.01,96,108);
  g.close(id,.02);g.close(child,.01);assert.equal(g.stats().count,0);
  g.close(other,.01);assert.equal(g.stats().count,1);
}
{
  const g=start();g.s.tf=1;
  const id=g.open(1,.02,95,103);
  const initial=structuredClone(g.s);
  g.step();
  const child=g.splitPosition(id,.01,95,108,true);
  g.step();assert.equal(g.order(child).sl,100);
  assert.equal(g.stats().count,0);
  g.back();assert.equal(g.order(child).sl,95);
  g.back();assert.deepEqual(g.s,initial);
}
