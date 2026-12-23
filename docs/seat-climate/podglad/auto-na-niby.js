// Podglad Seat Climate na PC: udawane auto dla emulatora (kit/tools/emu.js). Fotele przyjmuja kazdy poziom, z tylu brak wentylacji.
// Temperatury i to, kto siedzi, sa w auto-na-niby.json obok: zapisany plik dziala w podgladzie po sekundzie, bez restartu.
//   outside, cabin: stopnie C; passenger, rearLeft, rearRight: "person" (osoba), "child" (fotelik), "empty" (pusty)
// Uruchamia to podglad.cmd; do auta nie trafia.
const M=require('module'),o=M.prototype._compile,CAR=require('path').join(__dirname,'auto-na-niby.json');
M.prototype._compile=function(src,f){
 if(/hu-stub\.js$/.test(f)){
  const a=src.indexOf('    return {\n        watch: async (iface, inst, handlers)');if(a<0&&src.indexOf('\r\n')>=0)src=src.replace(/\r\n/g,'\n');
  const at=src.indexOf('    return {\n        watch: async (iface, inst, handlers)');
  if(at<0)throw new Error('hu-stub changed');
  src=src.slice(0,at)+`
    const C='de.bmw.infotainment.climate.Climate',lv={},F={heat:['statusSeatHeating','statusSeatHeater','oPFunctionStageSeatHeaterAIC'],cool:['statusSeatClimate','statusSeatClimate','oPFunctionStageSeatClimateAIC']},Q={DR:'Driver',PS:'Passenger',DRR:'DriverRear',PSR:'PassengerRear'};
    const car={outside:18,cabin:22,passenger:'child',rearLeft:'person',rearRight:'empty'},SITS={empty:0,child:1,person:3};
    const num=(v,a,b)=>Math.max(a,Math.min(b,Number(v)||0)),sits=(s)=>SITS[car[s]]===undefined?0:SITS[car[s]];
    let wheel=false;
    const all=()=>{try{Object.assign(car,JSON.parse(require('fs').readFileSync(${JSON.stringify(CAR)},'utf8').replace(/^\\uFEFF/,'')));}catch(e){/* zapis w toku albo literowka: zostaje poprzednie */}
      for(const k in F)for(const q in Q)hu.feed(C,F[k][0]+q,{[F[k][1]+q]:k==='cool'&&/R$/.test(q)&&q!=='DR'?15:(lv[k+q]||0)});
      hu.feed('de.bmw.infrastructure.EnvironmentalInformation','ExteriorTemperature',{temperatureExterior:Math.round((num(car.outside,-40,60)+40)*2)});
      hu.feed('de.bmw.body.steeringwheelcomfort.SteeringWheelClimate','heatingState',{functionalityCoded:true,availability:true,heating:wheel});
      hu.feed('de.bmw.infotainment.climate.Climate2','statusTemperatureInside',{temperatureInside:Math.round((num(car.cabin,6,31)-6)*10)});
      hu.feed('de.bmw.infotainment.vehicle.CDS2','statusSeatOccupancy',{statusSeatOccupyingDR:3,statusSeatOccupyingPS:sits('passenger'),statusSeatOccupyingRLH:sits('rearLeft'),statusSeatOccupyingRRH:sits('rearRight')});
      hu.feed('de.bmw.infrastructure.VehicleCondition','VehicleCondition',{statusConditionVehicle:10});};
    setInterval(all,1000);
    const take=async(p,f,v)=>{for(const k in F)for(const q in Q){const m=/^STUFE_(\\d)$/.exec(v[F[k][2]+Q[q]]);if(m)lv[k+q]=Number(m[1]);}setTimeout(all,300);};
    const ask=async(p,m,v)=>{if(m==='requestHeating')wheel=v.heating===true;setTimeout(all,300);};
`+src.slice(at).replace('proxy: null, error: null','proxy: {}, error: null').replace('call: no, set: no','call: ask, set: take');
 }
 return o.call(this,src,f);
};
