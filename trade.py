"""One confirmation, one short-lived request. Never replay an uncertain fill."""
import json
import re
import secrets
import time
from decimal import Decimal as D

TYPES = ['市价做多','市价做空','Buy Limit','Sell Limit','Buy Stop','Sell Stop']
ACTIONS = {'open':'新建','close':'平仓','cancel':'撤单','modify':'修改','split':'拆单','unsplit':'取消拆单'}
ERRORS = {129:'价格无效',130:'止损、止盈或挂单距离不符合要求',131:'手数无效',
          132:'休市',133:'交易被禁用',134:'保证金不足',135:'报价变动',136:'无报价',
          138:'重新报价',145:'订单位于冻结区',146:'交易环境忙',4108:'订单不存在',
          4109:'EA 无交易权限',9001:'请求过期或账户、品种、权限发生变化',
          9004:'拆单条件或原计划已变化',9002:'订单已变化，请重新核对',9003:'报价过期或超过价格偏差限制'}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def number(value):
    text = str(value)
    require(re.fullmatch(r'[0-9]{1,12}(?:\.[0-9]{1,10})?', text), '请输入有效的非负数字')
    return D(text)


def validate(data, req):
    login, server, mode = data['account'][0][:3]
    sym,digits,bid,ask,stamp,point,_,minimum,*rest = data['quote'][0]
    ready,maximum,distance,fresh = data.get('execution',[['0','0','0','0']])[0]
    require(ready=='1', '请检查 MT4 执行权限')
    require(req['account']==[login,server,mode] and req['symbol']==sym, '账户或品种已变化')
    action,kind,ticket = req['action'],req['kind'],req['ticket']
    require(action in ACTIONS and type(kind) is int and 0<=kind<6, '无效操作')
    bid,ask,point,minimum,maximum,step = map(number,[bid,ask,format(D(point),'f'),minimum,maximum,rest[-1]])
    gap=point*number(distance)
    require(point>0 and step>0 and maximum>=minimum>0, '合约信息不完整')
    pending=kind>=2
    buy=kind%2==0
    row=None
    if action=='open':
        require(ticket=='0','新单不能指定订单号')
    else:
        row=next((r for r in data.get('order',[]) if r[0]==ticket),None)
        require(row and row[1]==sym and int(row[2])==kind and row[:8]==req['original'], '原订单已变化')
        require(action=='modify' or action in (('cancel',) if pending else ('close','split','unsplit')), '操作与订单不匹配')
        plan=next((r for r in data.get('plan',[]) if r[0]==ticket),None)
        if action in ('split','unsplit'):
            require(data.get('splitVersion')==[['1']], '请升级并重新加载支持拆单的 EA')
            require(bool(plan)==(action=='unsplit'), '拆单状态已变化')
        if plan:
            require(action in ('unsplit','close') and req.get('plan')==plan, '请先取消拆单或重新核对计划')
    qty=number(req['qty'])
    if action in ('open','close','split'):
        require(minimum<=qty<=maximum and qty%step==0,'手数超限或不符合步长')
    if action in ('close','split'):
        left=number(row[3])-qty
        if action=='split':
            require(left>0,'拆单后必须保留部分仓位')
        require(left==0 or (left>=minimum and left%step==0),'剩余手数无效')
    if action in ('modify','cancel','unsplit'):
        require(qty==number(row[3]),'原手数已变化')
    price,sl,tp = (number(req[k]) for k in ('price','sl','tp'))
    if action not in ('cancel','unsplit'):
        require(fresh=='1' and ask>=bid>0,'等待最新报价')
        require(all(v%point==0 for v in (price,sl,tp)),'价格精度不符合品种要求')
    if action=='close' or (action=='open' and not pending):
        ref = (bid if buy else ask) if action=='close' else (ask if buy else bid)
        require(price>0 and abs(price-ref)<=10*point,'报价变化超过 10 Point，请重新确认')
    if action in ('open','modify','split'):
        require(price>0,'请填写交易价')
        if pending:
            delta=(ask-price,price-bid,price-ask,bid-price)[kind-2]
            require(delta>0 and delta>=gap,'挂单方向或距离无效')
        elif row:
            require(price==number(row[5]),'持仓开仓价不能修改')
        base=price if pending else (bid if buy else ask)
        for v,direction in ((sl,-1),(tp,1)):
            delta=(v-base)*direction*(1 if buy else -1)
            require(not v or (delta>0 and delta>=gap),'止损止盈方向或距离无效')
        if action=='split':
            direction=1 if buy else -1
            old_sl,old_tp=map(number,row[6:8])
            require((sl and (not old_sl or (sl-old_sl)*direction>0)) or
                    (tp and (not old_tp or (tp-old_tp)*direction<0)), '至少一个分批退出价需早于整单保护价')
            require(not sl or not old_sl or (sl-old_sl)*direction>=0, '拆出部分的止损不可越过整单止损')
            require(not tp or not old_tp or (tp-old_tp)*direction<=0, '请先将整单止盈改到远端，再为拆出部分设置较近止盈')
        if row:
            require((price,sl,tp)!=tuple(map(number,row[5:8])),'价格未修改')
    fields=[login,server,mode,sym,action,kind,ticket,qty,price,sl,tp]
    fields+=row[3:8] if row else [0]*5
    values=[format(x,'f') if isinstance(x,D) else str(x) for x in fields]
    require(all(v and not any(c in v for c in '\r\n\t') for v in values),'无效字段')
    return values


class Execution:
    def __init__(self,folder):
        self.folder=folder
        self.preview=None

    def status(self):
        if not self.folder or not (self.folder/'pending.json').exists():
            return None
        current=json.loads((self.folder/'pending.json').read_text())
        result=self.folder/'result.tsv'
        if result.exists():
            lines=result.read_text(encoding='utf-8-sig').splitlines()
            if len(lines)==2 and lines[1]=='end':
                rid,ticket,code,price=lines[0].split('\t')
                if rid==current['id']:
                    if code=='0':
                        return dict(current,state='ok',message=f'MT4 已执行 #{ticket}'+(' · '+price if D(price)>0 else ''))
                    if code not in ('1','128','-1'):
                        return dict(current,state='error',message=f'MT4 拒绝 {code} · '+ERRORS.get(int(code),'请查看专家日志'))
                    return dict(current,state='unknown',message='成交状态未知，请到 MT4 核对，切勿重复提交')
        if time.time()>current['until']+6:
            return dict(current,state='unknown',message='回报超时，请在 MT4 核对，切勿重复提交')
        return dict(current,state='waiting',message='已提交，等待 MT4 回报')

    def handle(self,op,body,data,nonce):
        active=self.status()
        if op=='ack':
            require(active and active['id']==body['id'] and active['state']!='waiting','状态已变更')
            require(not (self.folder/'busy.tsv').exists(),'EA 仍在处理，请先核对 MT4')
            (self.folder/'command.tsv').unlink(missing_ok=True)
            (self.folder/'pending.json').unlink()
            return {'ok':True}
        # A matching definitive reply is final. Never clear an uncertain request.
        if active and active['state'] in ('ok','error') and op=='preview':
            require(not any((self.folder/name).exists() for name in ('busy.tsv','command.tsv')), 'EA 正在更新订单')
            (self.folder/'pending.json').unlink()
            active=None
        require(not active,'请先核对上一次请求')
        require('status' not in data and nonce,'MT4 未连接')
        if op=='preview':
            fields=validate(data,body)
            rid=secrets.token_hex(12)
            self.preview=(rid,time.monotonic()+15,body,fields)
            return {'id':rid,'fields':fields}
        item=self.preview
        require(op=='confirm' and item and body.get('id')==item[0],'确认已失效')
        self.preview=None
        rid,expiry,req,fields=item
        require(time.monotonic()<expiry and validate(data,req)==fields,'订单已过期或已变化')
        require(not any((self.folder/name).exists() for name in ('command.tsv','busy.tsv')),'存在未处理的指令，请核对 MT4')
        until=int(time.time())+5
        content='\t'.join([rid,nonce,str(until),*fields])+'\r\n'
        pending={'id':rid,'until':until,'label':f'{fields[1]} #{fields[0]} · {fields[3]} · {ACTIONS[fields[4]]} {TYPES[int(fields[5])]} {fields[7]} 手'}
        tmp=self.folder/'pending.tmp'
        tmp.write_text(json.dumps(pending))
        tmp.replace(self.folder/'pending.json')
        tmp=self.folder/'command.tmp'
        tmp.write_bytes(content.encode())
        tmp.replace(self.folder/'command.tsv')
        return {'ok':True}
