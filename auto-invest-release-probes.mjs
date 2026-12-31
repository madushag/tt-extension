// Standalone offline test harness for Cash Manager for tastytrade.
// Usage: node auto-invest-release-probes.mjs /absolute/path/to/dist
// All Chrome APIs are mocked. It NEVER accesses a real browser, calls a real
// brokerage API, or sends a live order. "submit" is a recorded fake message.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (!process.argv[2]) throw new Error('Supply the built dist directory');
const dist = resolve(process.argv[2]);
const id = 'TEST-ACCOUNT';
const alarmName = 'excess-cash-check';
// Set a deterministic mock clock to a weekday during regular US market hours.
// This is only a test clock; no calendar/session status is inferred from it.
const RealDate = Date;
const testTime = new RealDate('2026-12-23T16:00:00Z').getTime();
globalThis.Date = class MockDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : [testTime])); }
  static now() { return testTime; }
};
const cases = [
  { name: 'Valid checks / happy-path control', expected: 1, expectedPrice: '100.00' },
  { name: 'Half-cent mid rounds a buy down', bid: '100.00', expected: 1, expectedPrice: '100.00' },
  { name: 'Live-order transport failure', ordersError: true, expected: 0 },
  { name: 'Missing live-order items in a successful response', orders: {}, expected: 0 },
  { name: 'Missing positions items in a successful response', positions: {}, expected: 0 },
  { name: 'Invalid margin input', margin: 'INVALID', expected: 0 },
  { name: 'Empty dry-run response', dryRun: {}, expected: 0 },
  { name: 'Empty dry-run data', dryRun: {data:{}}, expected: 0 },
  { name: 'Blocking dry-run warning', dryRun: {data:{warnings:[{code:'mock-blocking-warning'}]}}, expected: 0 },
  { name: 'No executable ask', ask:null, expected: 0 },
  { name: 'Existing live ETF order with different quantity', orders:{data:{items:[{id:'TEST-ORDER',status:'Live',legs:[{symbol:'VBIL',action:'Buy to Open',quantity:1}]}]}}, expected: 0 },
  { name: 'Existing live order whose second leg is ETF', orders:{data:{items:[{id:'TEST-ORDER',status:'Live',legs:[{symbol:'OTHER',quantity:1},{symbol:'VBIL',quantity:1}]}]}}, expected: 0 },
  { name: 'Opt-out while cooldown lock is persisted', stopAfterLock:true, expected: 0 },
  { name: 'Missing broker order ID (no false success notification)', submitResponse:{data:{}}, expected: 1, expectedConfirmed:false },
  { name: 'Existing cooldown lock', locked:true, expected: 0 },
  { name: 'Auto-Invest disabled', notEnabled:true, expected: 0 },
  { name: 'Unfilled buy on one-cent spread moves to ask', bid:'100.00', watch:{action:'Buy to Open',price:100}, expected: 1, expectedPrice:'100.01' },
  { name: 'Buy replacement shrinks to fit the cushion', bid:'100.00', watch:{action:'Buy to Open',price:100,quantity:25}, expected: 1, expectedPrice:'100.01', expectedQuantity:19 },
  { name: 'Unfilled sell on one-cent spread moves to bid', bid:'100.00', watch:{action:'Sell to Close',price:100.01}, expected: 1, expectedPrice:'100.00' },
  { name: 'Unfilled order on wider spread waits', watch:{action:'Buy to Open',price:100}, expected: 0 },
  { name: 'Unfilled order under a minute waits', bid:'100.00', watch:{action:'Buy to Open',price:100,age:30_000}, expected: 0 },
  { name: 'Stop all cancels unfilled Auto-Invest order', bid:'100.00', watch:{action:'Buy to Open',price:100}, stop:{type:'STOP_ALL_AUTO_INVEST'}, expected: 0 },
  { name: 'Disabling one account cancels its unfilled Auto-Invest order', bid:'100.00', watch:{action:'Buy to Open',price:100}, stop:{type:'SET_AUTO_INVEST',accountNumber:id,enabled:false}, expected: 0 }
];

const sleep = ms => new Promise(r => setTimeout(r,ms));
const results = [];
for (const [i,c] of cases.entries()) {
  const local = {
    privacyConsent:{granted:true,policyVersion:1,grantedAt:Date.now()},
    autoInvestAccounts:c.notEnabled?{}:{[id]:true},
    ...(c.locked?{autoTradeLocks:{[id]:Date.now()}}:{}),
    ...(c.watch?{autoOrderWatches:{[id]:{accountNumber:id,orderId:'WATCHED',symbol:'VBIL',action:c.watch.action,quantity:c.watch.quantity??10,startLimitPrice:c.watch.price,currentLimitPrice:c.watch.price,submittedAt:Date.now()-(c.watch.age??90_000),repriced:false,cancelRequested:false}}}:{})
  };
  let cancelled = false;
  const watchedOrder = status => ({id:'WATCHED',status,price:c.watch.price.toFixed(2),source:'tw-cash-ext-auto',legs:[{symbol:'VBIL',action:c.watch.action,quantity:c.watch.quantity??10,fills:[]}]});
  const sync = {twAutoInvestSettings:{frequencyPreset:'daily',customValue:30,customUnit:'minutes',cashCushion:500}};
  const mockSubmits = [], notices = [];
  let alarmListener, messageListener;
  const makeStore = (data, isLocal=false) => ({
    async get(keys) {
      const out = {};
      for(const k of Array.isArray(keys)?keys:[keys]) if(k in data) out[k]=structuredClone(data[k]);
      return out;
    },
    async set(values) {
      Object.assign(data,structuredClone(values));
      if(isLocal && c.stopAfterLock && 'autoTradeLocks' in values) delete data.autoInvestAccounts;
    },
    async remove(keys){for(const k of Array.isArray(keys)?keys:[keys]) delete data[k];}
  });
  const ok = body => ({ok:true,status:200,body});
  globalThis.chrome = {
    storage:{local:makeStore(local,true),sync:makeStore(sync),onChanged:{addListener(){}}},
    sidePanel:{async setPanelBehavior(){}},
    alarms:{async clear(){return true},async create(){},onAlarm:{addListener(fn){alarmListener=fn}}},
    runtime:{onInstalled:{addListener(){}},onStartup:{addListener(){}},onMessage:{addListener(fn){messageListener=fn}},async sendMessage(){}},
    notifications:{async create(_id,payload){notices.push(payload);return _id}},
    tabs:{
      async getCurrent(){return undefined},
      async query(){return [{id:1,active:true,url:'https://my.tastytrade.com/'}]},
      async sendMessage(_tab,request) {
        if(request.type==='TW_API_GET'){
          const {path}=request;
          if(path==='/customers/me/accounts') return ok({data:{items:[{account:{'account-number':id,nickname:'TEST ONLY'}}]}});
          if(path.endsWith('/balances')) return ok({data:{'account-number':id,'cash-balance':'2500','futures-overnight-margin-requirement':c.margin??'0','cryptocurrency-margin-requirement':'0'}});
          if(path.endsWith('/orders/live')){
            if(c.ordersError) throw new Error('Mock lookup error');
            if(c.watch) return ok({data:{items:[...(cancelled?[]:[watchedOrder('Live')]),...(c.stop?[{id:'MANUAL',status:'Live',price:'100.00',source:'tw-cash-ext-manual',legs:[{symbol:'OTHER',action:'Buy to Open',quantity:1}]}]:[])]}});
            return ok(c.orders??{data:{items:[]}});
          }
          if(c.watch && path.includes('/orders?')) return ok({data:{items:[watchedOrder(cancelled?'Cancelled':'Live')]}});
          if(path.endsWith('/positions')) return ok(c.positions??{data:{items:[]}});
          if(path.startsWith('/market-data/by-type')) return ok({data:{items:[{symbol:'VBIL',mark:'100',bid:c.bid??'99.99',ask:c.ask===null?null:'100.01','updated-at':new Date().toISOString()}]}});
          if(path.startsWith('/market-metrics')) return ok({data:{items:[]}});
        }
        if(request.type==='TW_API_POST'){
          if(request.path.endsWith('/orders/dry-run')) return ok(c.dryRun??{data:{'buying-power-effect':{'change-in-buying-power':'2000'},'fee-calculation':{'total-fees':'0'},warnings:[]}});
          if(request.path.endsWith('/orders')){
            mockSubmits.push(structuredClone(request));
            return ok(c.submitResponse??{data:{order:{id:'MOCK-CONFIRMED-ID',status:'Received'}}});
          }
        }
        if(c.watch && request.type==='TW_API_DELETE' && request.path.endsWith('/orders/WATCHED')){
          cancelled = true;
          return ok({data:watchedOrder('Cancel Requested')});
        }
        throw new Error('Unexpected mock request: '+JSON.stringify(request));
      }
    }
  };
  await import(pathToFileURL(resolve(dist,'service-worker.js')).href+'?probe='+i);
  let stopOk = true;
  if(c.stop){
    const send = message => new Promise(r => messageListener(message, {}, r));
    const response = await send(c.stop);
    stopOk = response.ok && response.cancelledOrders===1 && !response.cancelFailed && cancelled;
    await send({type:'SET_AUTO_INVEST',accountNumber:id,enabled:true});
    alarmListener({name:'auto-order-watch'});
  } else if(c.watch){
    alarmListener({name:'auto-order-watch'});
    await sleep(c.expected ? 1200 : 30);
  } else {
    alarmListener({name:alarmName});
  }
  await sleep(30);
  const confirmed=notices.some(n=>/submitted/i.test(n.title)&&!/not submitted/i.test(n.title));
  const priceOk=(c.expectedPrice===undefined||mockSubmits[0]?.body?.price===c.expectedPrice)&&(c.expectedQuantity===undefined||mockSubmits[0]?.body?.legs?.[0]?.quantity===c.expectedQuantity);
  const pass=stopOk&&mockSubmits.length===c.expected&&priceOk&&(c.expectedConfirmed===undefined||confirmed===c.expectedConfirmed);
  const result={scenario:c.name,expectedMockSubmits:c.expected,actualMockSubmits:mockSubmits.length,pass};
  if(c.expectedConfirmed!==undefined){result.expectedConfirmed=c.expectedConfirmed;result.actualConfirmed=confirmed}
  results.push(result);
}
console.table(results);
console.log(JSON.stringify(results,null,2));
const failed=results.filter(r=>!r.pass).length;
console.log(`\n${results.length-failed}/${results.length} checks passed; ${failed} checks failed. No genuine network traffic or live trading occurred.`);
if(failed) process.exitCode=1;
