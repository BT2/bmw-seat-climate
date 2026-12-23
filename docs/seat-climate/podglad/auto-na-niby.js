// Podglad Seat Climate na PC: udawane auto dla emulatora (kit/tools/emu.js). Fotele przyjmuja kazdy poziom, z tylu brak wentylacji.
// Temperatury, zaplon i to, kto siedzi, zapisuje panel.js w preview/udawane-auto.json; tu sa czytane co sekunde.
//   obeys: false - fotele i kierownica nie wykonuja polecen aplikacji (auto nie potwierdza)
//   fotel: "belted", "unbelted" (auto zna tylko pas), "person", "child", "empty" (czujnik), "silent" (nic)
// Uruchamia to podglad.cmd; do auta nie trafia.
const M=require('module'),o=M.prototype._compile,CAR=require('path').join(__dirname,'..','..','..','preview','udawane-auto.json');
M.prototype._compile=function(src,f){
 if(/hu-stub\.js$/.test(f)){
  const a=src.indexOf('    return {\n        watch: async (iface, inst, handlers)');if(a<0&&src.indexOf('\r\n')>=0)src=src.replace(/\r\n/g,'\n');
  const at=src.indexOf('    return {\n        watch: async (iface, inst, handlers)');
  if(at<0)throw new Error('hu-stub changed');
  src=src.slice(0,at)+`
    const C='de.bmw.infotainment.climate.Climate',lv={},F={heat:['statusSeatHeating','statusSeatHeater','oPFunctionStageSeatHeaterAIC'],cool:['statusSeatClimate','statusSeatClimate','oPFunctionStageSeatClimateAIC']},Q={DR:'Driver',PS:'Passenger',DRR:'DriverRear',PSR:'PassengerRear'};
    const car={ignition:true,obeys:true,outside:5,cabin:12,driver:'belted',passenger:'unbelted',rearLeft:'unbelted',rearRight:'unbelted'},SITS={empty:0,child:1,person:3},BELT={unbelted:0,belted:1};
    const num=(v,a,b)=>Math.max(a,Math.min(b,Number(v)||0)),sits=(s)=>SITS[car[s]]===undefined?7:SITS[car[s]],belt=(s)=>BELT[car[s]]===undefined?3:BELT[car[s]];
    let wheel=false;
    const all=()=>{try{Object.assign(car,JSON.parse(require('fs').readFileSync(${JSON.stringify(CAR)},'utf8').replace(/^\\uFEFF/,'')));}catch(e){/* zapis w toku albo literowka: zostaje poprzednie */}
      if(!car.ignition){for(const k in lv)lv[k]=0;wheel=false;}      // zaplon wylaczony: fotele i kierownica gasna
      for(const k in F)for(const q in Q)hu.feed(C,F[k][0]+q,{[F[k][1]+q]:k==='cool'&&/R$/.test(q)&&q!=='DR'?15:(lv[k+q]||0)});
      hu.feed('de.bmw.infrastructure.EnvironmentalInformation','ExteriorTemperature',{temperatureExterior:Math.round((num(car.outside,-40,60)+40)*2)});
      hu.feed('de.bmw.body.steeringwheelcomfort.SteeringWheelClimate','heatingState',{functionalityCoded:true,availability:true,heating:wheel});
      hu.feed('de.bmw.infotainment.climate.Climate2','statusTemperatureInside',{temperatureInside:Math.round((num(car.cabin,6,31)-6)*10)});
      hu.feed('de.bmw.infotainment.vehicle.CDS2','statusSeatOccupancy',{statusSeatOccupyingDR:sits('driver'),statusSeatOccupyingPS:sits('passenger'),statusSeatOccupyingRLH:sits('rearLeft'),statusSeatOccupyingRRH:sits('rearRight')});
      hu.feed('de.bmw.infotainment.vehicle.CDS2','statusBeltContacts2',{statusBeltBuckleSwitchDR:belt('driver'),statusBeltBuckleSwitchPS:belt('passenger'),statusBeltBuckleSwitchRLH:belt('rearLeft'),statusBeltBuckleSwitchRRH:belt('rearRight')});
      hu.feed('de.bmw.infrastructure.VehicleCondition','VehicleCondition',{statusConditionVehicle:car.ignition?10:5});};
    setInterval(all,1000);
    const take=async(f,v)=>{if(car.obeys===false)return;for(const k in F)for(const q in Q){const m=/^STUFE_(\\d)$/.exec(v[F[k][2]+Q[q]]);if(m)lv[k+q]=Number(m[1]);}setTimeout(all,300);};
    const ask=async(m,v)=>{if(!Array.isArray(v.requestor))throw new Error('requestor: Not an array');if(car.obeys===false)return;if(m==='requestHeating')wheel=v.heating===true;setTimeout(all,300);};
`+src.slice(at).replace('proxy: null, error: null','proxy: {setValue: take, callMethod: ask}, error: null').replace('call: no, set: no','call: (p,m,v)=>p.callMethod(m,v), set: (p,f,v)=>p.setValue(f,v)');
 }
 return o.call(this,src,f);
};
