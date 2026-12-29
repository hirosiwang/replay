#property strict
#property description "Zhuke MT4 bridge v3. Partial exits. Execution disabled by default."
string root="Zhuke\\";
string previous="", request="";
uint lastSeen=0, lastHistory=0, lastOrders=0;
int historyCount=-1;
string historyKey="";
int periods[]={60,240,1440,10080};
datetime stamps[4];

int OnInit(){
   if(IsTesting() || !EventSetMillisecondTimer(400)) return INIT_FAILED;
   return INIT_SUCCEEDED;
}


int Output(string name){
   return FileOpen(root+name+".tmp",FILE_WRITE|FILE_CSV|FILE_ANSI,'\t',CP_UTF8);
}
bool Publish(int f,string name){
   FileWrite(f,"end");
   FileClose(f);
   return FileMove(root+name+".tmp",0,root+name+".tsv",FILE_REWRITE);
}
void Orders(int f,bool history){
   int total=history?OrdersHistoryTotal():OrdersTotal();
   for(int i=total-1;i>=0;i--){
      if(!OrderSelect(i,SELECT_BY_POS,history?MODE_HISTORY:MODE_TRADES)) continue;
      if(OrderType()>5) continue;
      FileWrite(f,history?"past":"order",OrderTicket(),OrderSymbol(),OrderType(),OrderLots(),
         (long)OrderOpenTime(),OrderOpenPrice(),OrderStopLoss(),OrderTakeProfit(),
         (long)OrderCloseTime(),OrderClosePrice(),OrderProfit(),OrderSwap(),OrderCommission());
   }
}
bool Bars(int f,string sym,int n){
   bool ready=true;
   for(int j=0;j<4;j++){
      MqlRates rates[];
      int count=CopyRates(sym,periods[j],0,n,rates);
      if(count<1){ ready=false; continue; }
      for(int i=0;i<count;i++)
         FileWrite(f,"bar",periods[j],(long)rates[i].time,rates[i].open,rates[i].high,rates[i].low,rates[i].close);
      if(n>1) stamps[j]=rates[count-1].time;
   }
   return ready;
}
input bool EnableExecution=false;
string observed="";
datetime quoteTime=0;
uint quoteSeen=0;
bool haveTick=false;

bool Enabled(){
   return EnableExecution && IsConnected() && IsExpertEnabled() &&
          MQLInfoInteger(MQL_TRADE_ALLOWED) && AccountInfoInteger(ACCOUNT_TRADE_ALLOWED) &&
          AccountInfoInteger(ACCOUNT_TRADE_EXPERT) && !IsStopped();
}
bool Fresh(){return haveTick && GetTickCount()-quoteSeen<15000;}

// One in-memory partial exit per ticket. Never close and reopen to simulate a split.
struct ExitPlan {
   int ticket,account,kind,mode,error;
   string broker,sym;
   datetime opened;
   double lots,entry,sl,tp,part,stop,target;
};
ExitPlan plans[];
void OnDeinit(const int reason){
   EventKillTimer();
   ArrayFree(plans);
}

int FindPlan(int ticket){
   for(int i=0;i<ArraySize(plans);i++) if(plans[i].ticket==ticket) return i;
   return -1;
}
void DropPlan(int index){
   int last=ArraySize(plans)-1;
   if(index<0 || index>last) return;
   if(index<last) plans[index]=plans[last];
   ArrayResize(plans,last);
}
bool SameAccount(int i){
   return plans[i].account==AccountNumber() && plans[i].broker==AccountServer() &&
          plans[i].mode==AccountInfoInteger(ACCOUNT_TRADE_MODE);
}
bool AddPlan(double part,double stop,double target){
   int side=OrderType();
   string sym=OrderSymbol();
   double step=MarketInfo(sym,MODE_LOTSTEP), minimum=MarketInfo(sym,MODE_MINLOT);
   double dir=side==OP_BUY?1:-1;
   double price=MarketInfo(sym,side==OP_BUY?MODE_BID:MODE_ASK);
   double sl=OrderStopLoss(),tp=OrderTakeProfit();
   if(side>OP_SELL || FindPlan(OrderTicket())>=0 || minimum<=0 || step<=0 ||
      part<minimum || OrderLots()-part<minimum-1e-8 || MathAbs(part/step-MathRound(part/step))>1e-7) return false;
   if(stop<0 || target<0 || (stop>0 && ((price-stop)*dir<=0 || (sl>0 && (stop-sl)*dir<0))) ||
      (target>0 && ((target-price)*dir<=0 || (tp>0 && (target-tp)*dir>0)))) return false;
   if(stop==sl) stop=0;
   if(target==tp) target=0;
   if(stop==0 && target==0) return false;
   int n=ArraySize(plans);
   if(ArrayResize(plans,n+1)!=n+1) return false;
   plans[n].ticket=OrderTicket(); plans[n].account=AccountNumber(); plans[n].broker=AccountServer();
   plans[n].mode=(int)AccountInfoInteger(ACCOUNT_TRADE_MODE);
   plans[n].sym=sym; plans[n].kind=side; plans[n].opened=OrderOpenTime();
   plans[n].lots=OrderLots(); plans[n].entry=OrderOpenPrice(); plans[n].sl=sl; plans[n].tp=tp;
   plans[n].part=part; plans[n].stop=stop; plans[n].target=target; plans[n].error=0;
   return true;
}
void MonitorPlans(){
   if(!IsConnected()) return;
   for(int i=ArraySize(plans)-1;i>=0;i--){
      if(!SameAccount(i)){DropPlan(i);continue;}
      int ticket=plans[i].ticket;
      if(!OrderSelect(ticket,SELECT_BY_TICKET)) continue;
      if(OrderCloseTime()!=0 || OrderSymbol()!=plans[i].sym || OrderType()!=plans[i].kind ||
         OrderOpenTime()!=plans[i].opened || OrderOpenPrice()!=plans[i].entry ||
         OrderLots()!=plans[i].lots || OrderStopLoss()!=plans[i].sl || OrderTakeProfit()!=plans[i].tp){
         DropPlan(i);continue;
      }
      if(plans[i].error!=0 || !Enabled() || !IsTradeAllowed()) continue;
      string sym=plans[i].sym;
      double dir=plans[i].kind==OP_BUY?1:-1;
      double price=MarketInfo(sym,dir>0?MODE_BID:MODE_ASK);
      if(price<=0 || TimeCurrent()-(datetime)MarketInfo(sym,MODE_TIME)>15) continue;
      if((plans[i].stop>0 && (price-plans[i].stop)*dir<=0) ||
         (plans[i].target>0 && (price-plans[i].target)*dir>=0)){
         // Consume before calling MT4. A timeout must never submit a second close.
         plans[i].error=-1;
         ResetLastError();
         if(SameAccount(i) && OrderClose(ticket,plans[i].part,price,10,clrNONE)){
            DropPlan(i); historyKey="";
         }else{
            int code=GetLastError();
            plans[i].error=code==0?-1:code;
            Print("Zhuke partial exit suspended #",ticket," error ",plans[i].error);
         }
      }
   }
}

void Execute(string nonce,string sym,int login,string server){
   if(!FileIsExist(root+"command.tsv")) return;
   if(!FileMove(root+"command.tsv",0,root+"busy.tsv",0)) return;
   int r=FileOpen(root+"busy.tsv",FILE_READ|FILE_CSV|FILE_ANSI,'\t',CP_UTF8);
   if(r==INVALID_HANDLE) return;
   string id=FileReadString(r), watch=FileReadString(r);
   long deadline=StringToInteger(FileReadString(r));
   int account=(int)StringToInteger(FileReadString(r));
   string broker=FileReadString(r);
   int mode=(int)StringToInteger(FileReadString(r));
   string symbol=FileReadString(r), action=FileReadString(r);
   int kind=(int)StringToInteger(FileReadString(r)), ticket=(int)StringToInteger(FileReadString(r));
   double qty=FileReadNumber(r),price=FileReadNumber(r),sl=FileReadNumber(r),tp=FileReadNumber(r);
   double oldQty=FileReadNumber(r);
   long opened=(long)FileReadNumber(r);
   double entry=FileReadNumber(r),oldSL=FileReadNumber(r),oldTP=FileReadNumber(r);
   FileClose(r);
   int error=9001;
   double fill=0;
   int digits=(int)MarketInfo(sym,MODE_DIGITS);
   double point=MarketInfo(sym,MODE_POINT), bid=MarketInfo(sym,MODE_BID), ask=MarketInfo(sym,MODE_ASK);
   bool buy=kind%2==0;
   bool create=action=="open", closing=action=="close", cancel=action=="cancel";
   bool split=action=="split", removePlan=action=="unsplit";
   long remaining=deadline-(long)TimeGMT();
   if(Enabled() && StringLen(id)==24 && StringLen(watch)>=24 &&
      StringSubstr(watch,0,24)==StringSubstr(nonce,0,24) && remaining>=0 && remaining<=5 &&
      account==login && login==AccountNumber() && broker==server && server==AccountServer() &&
      mode==AccountInfoInteger(ACCOUNT_TRADE_MODE) && symbol==sym && qty>0 && kind>=0 && kind<=5 &&
      (create || closing || cancel || split || removePlan || action=="modify")){
      bool valid=create ? ticket==0 : ticket>0 && OrderSelect(ticket,SELECT_BY_TICKET) &&
         OrderCloseTime()==0 && OrderSymbol()==sym && OrderType()==kind && OrderOpenTime()==opened &&
         MathAbs(OrderLots()-oldQty)<0.00000001 && MathAbs(OrderOpenPrice()-entry)<point/2 &&
         MathAbs(OrderStopLoss()-oldSL)<point/2 && MathAbs(OrderTakeProfit()-oldTP)<point/2;
      double ref=closing?(buy?bid:ask):(buy?ask:bid);
      if(!valid || (closing && (kind>=2 || qty>oldQty)) || (cancel && kind<2)) error=9002;
      else if((split || removePlan) && kind>=2) error=9004;
      else if(removePlan){
         int index=FindPlan(ticket);
         if(index>=0 && SameAccount(index)){DropPlan(index);error=0;}
         else error=9004;
      }
      else if(!cancel && (!Fresh() || bid<=0 || ask<bid || point<=0 ||
              ((closing || (create && kind<2)) && MathAbs(price-ref)>10.0001*point))) error=9003;
      else if(split) error=AddPlan(qty,sl,tp)?0:9004;
      else if(action=="modify" && FindPlan(ticket)>=0) error=9004;
      else if(IsTradeAllowed() && AccountNumber()==login && AccountServer()==server){
         bool done=false;
         ResetLastError();
         if(create){
            ticket=OrderSend(sym,kind,qty,kind<2?ref:price,10,sl,tp,"ZK-"+id,18764,0,clrNONE);
            done=ticket>0;
         }else if(closing) done=OrderClose(ticket,qty,ref,10,clrNONE);
         else if(cancel) done=OrderDelete(ticket,clrNONE);
         else done=OrderModify(ticket,kind<2?entry:price,sl,tp,OrderExpiration(),clrNONE);
         error=done?0:GetLastError();
         if(!done && error==0) error=-1;
         if(done && closing) DropPlan(FindPlan(ticket));
         if(done && OrderSelect(ticket,SELECT_BY_TICKET)){
            if(create) fill=OrderOpenPrice();
            if(closing && OrderCloseTime()>0) fill=OrderClosePrice();
         }
         historyKey="";
      }
   }
   int f=Output("result");
   if(f==INVALID_HANDLE) return;
   FileWrite(f,id,ticket,error,DoubleToString(fill,digits));
   if(Publish(f,"result")) FileDelete(root+"busy.tsv");
}

void OnTimer(){
   MonitorPlans();
   int r=FileOpen(root+"watch.txt",FILE_READ|FILE_TXT|FILE_ANSI|FILE_SHARE_READ,'\t',CP_UTF8);
   if(r==INVALID_HANDLE) return;
   string nonce=FileReadString(r), wanted=FileReadString(r);
   FileClose(r);
   uint now=GetTickCount();
   if(nonce=="") return;
   if(nonce!=request){request=nonce;lastSeen=now;}
   if(now-lastSeen>6000) return;
   int f=Output("state");
   if(f==INVALID_HANDLE) return;
   FileWrite(f,"watch",nonce);
   int login=AccountNumber();
   string server=AccountServer();
   if(!IsConnected() || login<=0){
      haveTick=false; observed=""; FileWrite(f,"offline"); Publish(f,"state"); previous=""; return;
   }
   string sym="";
   for(int i=0;i<SymbolsTotal(true);i++){
      string name=SymbolName(i,true);
      if(name=="") continue;
      FileWrite(f,"symbol",name);
      if(sym=="" || name==wanted || (wanted=="" && name==Symbol())) sym=name;
   }
   if(sym==""){FileWrite(f,"empty");Publish(f,"state");return;}
   string key=server+"|"+IntegerToString(login)+"|"+sym;
   datetime stamp=(datetime)MarketInfo(sym,MODE_TIME);
   if(key!=observed || now-lastSeen>5000){observed=key;quoteTime=stamp;haveTick=false;}
   if(stamp>quoteTime){quoteTime=stamp;quoteSeen=now;haveTick=true;}
   Execute(nonce,sym,login,server);
   FileWrite(f,"splitVersion",1);
   for(int k=0;k<ArraySize(plans);k++)
      if(SameAccount(k)) FileWrite(f,"plan",plans[k].ticket,plans[k].part,plans[k].stop,plans[k].target,plans[k].error);
   FileWrite(f,"execution",Enabled()?1:0,MarketInfo(sym,MODE_MAXLOT),
      (int)MarketInfo(sym,MODE_STOPLEVEL),Fresh()?1:0);
   bool refresh=(previous!=key || now-lastHistory>=30000);
   for(int j=0;j<4;j++) if(iTime(sym,periods[j],0)!=stamps[j]) refresh=true;
   if(refresh){
      int out=Output("series");
      if(out!=INVALID_HANDLE){
         FileWrite(out,"key",key);
         bool full=Bars(out,sym,480);
         if(Publish(out,"series") && full){lastHistory=now; previous=key;}
      }
   }
   FileWrite(f,"key",key);
   FileWrite(f,"account",login,server,(int)AccountInfoInteger(ACCOUNT_TRADE_MODE),AccountCurrency(),
      AccountBalance(),AccountEquity(),AccountProfit(),AccountMargin(),AccountFreeMargin(),AccountLeverage());
   FileWrite(f,"quote",sym,(int)MarketInfo(sym,MODE_DIGITS),MarketInfo(sym,MODE_BID),MarketInfo(sym,MODE_ASK),
      (long)MarketInfo(sym,MODE_TIME),MarketInfo(sym,MODE_POINT),MarketInfo(sym,MODE_LOTSIZE),
      MarketInfo(sym,MODE_MINLOT),MarketInfo(sym,MODE_SWAPLONG),MarketInfo(sym,MODE_SWAPSHORT),
      (int)MarketInfo(sym,MODE_SWAPTYPE),MarketInfo(sym,MODE_LOTSTEP));
   Bars(f,sym,1);
   Orders(f,false);
   // Closed orders change much less frequently than quotes.
   int total=OrdersHistoryTotal();
   if(historyKey!=key || total!=historyCount || now-lastOrders>=30000){
      int hist=Output("history");
      if(hist!=INVALID_HANDLE){
         FileWrite(hist,"key",key);
         Orders(hist,true);
         if(login==AccountNumber() && server==AccountServer()){
            if(Publish(hist,"history")){
               historyKey=key; historyCount=total; lastOrders=now;
            }
         }else FileClose(hist);
      }
   }
   if(login!=AccountNumber() || server!=AccountServer() || !IsConnected()){FileClose(f);return;}
   Publish(f,"state");
}
