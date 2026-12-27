import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker,{CATALOG,buildFleet,matches,parseVehicles,fresh,parseMavGtfs,MAV_FEEDS} from './positions.mjs';
const at=Math.floor(Date.now()/1000),status={bkk:'ok',mav:'ok'};
const position=(plate,id,extra={})=>({vehicleId:'BKK_'+id,licensePlate:plate,routeId:'3190',destination:'Batthyány tér',lat:47.5,lon:19.05,timestamp:at-10,bearing:0,source:'BKK OpenData',agency:'BKK',isEstimated:false,...extra});
const row=(result,id)=>result.vehicles.find(v=>v.id===id);
test('Three Tatras are three simultaneous vehicles, regardless of type',()=>{
 const result=buildFleet([position('V4012',1),position('V4064',2),position('V4120',3)],[],status,at);
 assert.deepEqual(result.vehicles.filter(v=>v.status==='ok').map(v=>v.id).sort(),['tatra-4012','tatra-4064','tatra-4120']);
 assert.equal(result.fleet.length,22);assert.equal(new Set(result.fleet.map(v=>v.id)).size,22);
});
test('Plate matches survive provider identifier changes; reassigned identifiers are rejected',()=>{
 assert.equal(row(buildFleet([position('V4064',9999),position('V9999',6219)],[],status,at),'tatra-4064').vehicleId,'BKK_9999');
 assert.equal(row(buildFleet([position('V9999',6219)],[],status,at),'caf-2202').status,'unavailable');
});
test('Unavailable vehicles stay registered, including both cogwheel cars and boat',()=>{
 const result=buildFleet([],[],status,at);
 for(const id of ['fog-0051','fog-0061','ship-lanchid','gyermekvasut-fenyvonat']){assert.equal(row(result,id).status,'unavailable');assert.equal(row(result,id).lat,undefined);}
 assert.equal(result.vehicles.length,CATALOG.length);
});
test('Cogwheel motor and control car receive independent positions',()=>{
 const result=buildFleet([position('F0051',51),position('F0061',61)],[],status,at);
 assert.equal(row(result,'fog-0051').status,'ok');assert.equal(row(result,'fog-0061').status,'ok');
});
test('UV special service locator is accepted only with its official identifier and holiday route',()=>{
 const good=position('JARMU1',7834,{routeId:'F3190'});
 assert.equal(row(buildFleet([good],[],status,at),'uv-3873-3888').status,'ok');
 for(const change of [{routeId:'3190'},{vehicleId:'BKK_123'},{licensePlate:'JARMU2'}])assert.equal(row(buildFleet([{...good,...change}],[],status,at),'uv-3873-3888').status,'unavailable');
});
test('Stale, future, estimated, missing and out-of-area measurements cannot create markers',()=>{
 for(const extra of [{timestamp:at-121},{timestamp:at+31},{timestamp:null},{lat:NaN},{lon:20},{isEstimated:true}]){const v=position('V4012',1,extra);assert.equal(fresh(v,at),false);assert.equal(row(buildFleet([v],[],status,at),'tatra-4012').status,'unavailable');}
 assert.equal(fresh(position('V4012',1,{timestamp:at-120}),at),true);
});
test('BKK and MAV mirror of one vehicle produce one registry row and prefer the latest measurement',()=>{
 const bkk=position('V4012',1),mav=position('V4012',1,{vehicleId:'BKK:1',source:'MÁVPlusz',holiday:true,timestamp:at-5});
 const result=buildFleet([bkk],[mav],status,at);
 assert.equal(row(result,'tatra-4012').source,'MÁVPlusz');assert.equal(result.fleet.length,22);assert.equal(result.vehicles.filter(v=>v.status==='ok').length,1);
});
test('New official holiday vehicles are discovered; ordinary and stale vehicles are excluded',()=>{
 const extra=position('V5000',777,{routeId:'F3190'}),mirror={...extra,vehicleId:'BKK:777',source:'MÁVPlusz',routeId:null,holiday:true};
 const result=buildFleet([extra,position('V5001',778),position('V5002',779,{routeId:'F3190',timestamp:at-121})],[mirror],status,at);
 assert.equal(result.fleet.length,23);assert.equal(row(result,'bkk-777').status,'ok');assert.equal(result.fleet.at(-1).name,'Fényvillamos (V5000)');
});
test('MAV UIC matches physical number, and HÉV matching is restricted to suburban rail',()=>{
 const train={...position(null,'x'),vehicleId:'MAV:431095',agency:'MÁV',source:'MÁVPlusz',uicCode:'915504310959',mode:'RAIL'};
 assert.equal(matches(CATALOG.find(v=>v.id==='mav-szili-431095'),train),true);
 const hev=CATALOG.find(v=>v.id==='mav-hev-83');assert.equal(matches(hev,{...train,uicCode:'83'}),false);assert.equal(matches(hev,{...train,uicCode:'83',mode:'SUBURBAN_RAILWAY'}),true);
});
test('Provider failures are distinguished from no fresh measurement',()=>{
 const result=buildFleet([],[],{bkk:'error',mav:'ok'},at);assert.equal(row(result,'tatra-4012').status,'unavailable');
 const failure=buildFleet([],[],{bkk:'error',mav:'error'},at);assert.equal(row(failure,'tatra-4012').status,'error');assert.equal(row(failure,'ship-lanchid').status,'unavailable');
});
test('Textproto parser handles separate vehicle entities and zero bearing',()=>{
 const fixture=['4012','4120'].map((plate,i)=>`entity {\n id: "VehiclePosition-BKK_${i}"\n vehicle {\n trip { route_id: "F3190" }\n position { latitude: 47.5 longitude: 19.05 bearing: 0 }\n timestamp: ${at}\n vehicle { license_plate: "V${plate}" label: "Batthyány tér" }\n }\n}`).join('\n');
 const parsed=parseVehicles(fixture);assert.equal(parsed.length,2);assert.equal(parsed[1].licensePlate,'V4120');assert.equal(parsed[0].bearing,0);
});
test('API supports both schemas, rejects estimates and keeps cached raw data separate from response schema',async()=>{
 const originalFetch=globalThis.fetch,cache=new Map();let calls=0;
 globalThis.caches={default:{match:async key=>cache.get(key.url)?.clone(),put:async(key,value)=>cache.set(key.url,value)}};
 globalThis.fetch=async url=>{
  calls++;
  if(String(url).includes('go.bkk.hu'))return new Response(`entity {\n id: "VehiclePosition-BKK_4809"\n vehicle { license_plate: "V4064" latitude: 47.5 longitude: 19.05 timestamp: ${at} route_id: "3190" }\n}`);
  return Response.json({data:{vehiclePositions:[{vehicleId:'BKK:987',licensePlate:'V4012',isEstimated:false,lat:47.51,lon:19.06,lastUpdated:at,heading:32,trip:{routeShortName:'19',route:{agency:{name:'BKK'},mode:'TRAM'}}},{vehicleId:'BKK:988',licensePlate:'V4120',isEstimated:true,lat:47.51,lon:19.06,lastUpdated:at,trip:{route:{agency:{name:'BKK'}}}}]}});
 };
 try{
  const get=path=>worker.fetch(new Request('https://worker.test'+path),{BKK_API_KEY:'test-placeholder'});
  assert.equal((await (await get('/api/fleet')).json()).fleet.length,22);assert.equal(calls,0);
  const legacy=await (await get('/api/positions')).json();assert.equal(legacy.vehicles.length,9);assert.equal(legacy.vehicles.find(v=>v.id==='tatra').status,'ok');
  const response=await get('/api/positions?schema=2'),body=await response.json();assert.equal(body.schemaVersion,2);assert.equal(row(body,'tatra-4012').status,'ok');assert.equal(row(body,'tatra-4120').status,'unavailable');assert.equal(calls,2);assert.equal(response.headers.get('Cache-Control'),'no-store');assert.equal(JSON.stringify(body).includes('test-placeholder'),false);
  assert.equal((await get('/api/lookup?plate=UNRELATED')).status,400);
  assert.equal((await worker.fetch(new Request('https://worker.test/api/positions',{method:'POST'}),{})).status,405);
 }finally{globalThis.fetch=originalFetch;delete globalThis.caches;}
});

// A fény-HÉV élő azonosítója egyelőre nem megfigyelt; a szintetikus rekord csak a feldolgozást teszteli.
const varint=n=>{let v=BigInt(n),out=[];while(v>=128n){out.push(Number(v&127n)|128);v>>=7n;}out.push(Number(v));return Buffer.from(out);};
const msg=(...parts)=>Buffer.concat(parts);
const bytes=(id,b)=>{b=Buffer.from(b);return msg(varint(id*8+2),varint(b.length),b);};
const num=(id,n)=>msg(varint(id*8),varint(n));
const float=(id,n)=>{const b=Buffer.alloc(4);b.writeFloatLE(n);return msg(varint(id*8+5),b);};
const hevEntity=({id='1:83',route='1:1164|FONT|MNR2007|440|H5||FFFFFF|821066|109||H5',time=at,lat=47.55,lon=19.04}={})=>bytes(2,bytes(4,msg(bytes(8,bytes(1,id)),bytes(1,bytes(5,route)),bytes(2,msg(float(1,lat),float(2,lon))),num(5,time))));
const feed=(...entities)=>msg(bytes(1,bytes(1,'2.0')),...entities);
test('HÉV GTFS exact identifier and HÉV route required; valid fresh H5 position is returned',()=>{
 const rows=parseMavGtfs(feed(hevEntity({id:'1:995'}),hevEntity()),MAV_FEEDS.hev,at);
 assert.equal(rows.length,1);assert.equal(rows[0].id,'mav-hev-83');assert.equal(rows[0].status,'ok');assert.equal(rows[0].routeName,'H5');assert.equal(rows[0].isEstimated,false);
 for(const opts of [{id:'1:183'},{id:'1:995'},{route:'1:abc|Z70'},{time:at-301},{time:at+31},{lat:50}]){
  const v=parseMavGtfs(feed(hevEntity(opts)),MAV_FEEDS.hev,at)[0];assert.equal(v.status,'unavailable');assert.equal(v.lat,undefined);
 }
});
test('Separate HEV endpoint, cache and disabled mode preserve existing rail/bus response sizes',async()=>{
 const originalFetch=globalThis.fetch,cache=new Map();let calls=[];
 globalThis.caches={default:{match:async key=>cache.get(key.url)?.clone(),put:async(key,value)=>cache.set(key.url,value)}};
 globalThis.fetch=async url=>{calls.push(String(url));return new Response(String(url).includes('1_1164')?feed(hevEntity()):feed());};
 try{
  const get=async (q,env={})=>(await worker.fetch(new Request('https://worker.test/api/mav-positions?'+q),env)).json();
  assert.equal((await get('feed=hev&extended=1')).vehicles[0].status,'ok');
  assert.equal((await get('feed=hev')).vehicles[0].id,'mav-hev-83');
  assert.equal(calls.length,1);
  assert.equal((await get('feed=rail&extended=1')).vehicles.length,3);
  assert.equal((await get('feed=rail')).vehicles[0].id,'mav-szili-431095');
  assert.equal((await get('feed=rail')).vehicles.length,1);
  assert.equal((await get('feed=bus&extended=1')).vehicles.length,2);
  assert.equal((await get('feed=bus')).vehicles.length,1);
  assert.equal(calls.length,3);
  assert.equal((await get('feed=hev',{MAV_GTFS_DISABLED:'1'})).vehicles[0].status,'unavailable');
 }finally{globalThis.fetch=originalFetch;delete globalThis.caches;}
});
