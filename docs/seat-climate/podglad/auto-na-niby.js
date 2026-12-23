// Podglad Seat Climate na PC: udawane auto dla emulatora (kit/tools/emu.js). Fotele przyjmuja kazdy poziom, na dworze jest -3,5 C, w kabinie 12 C,
// pasazer = fotelik, lewy tyl = osoba, prawy tyl = pusty, z tylu brak wentylacji. Uruchamia to podglad.cmd; do auta nie trafia.
const M=require('module'),o=M.prototype._compile;
M.prototype._compile=function(src,f){
 if(/hu-stub\.js$/.test(f)){
  const a=src.indexOf('    return {\n        watch: async (iface, inst, handlers)');if(a<0&&src.indexOf('\r\n')>=0)src=src.replace(/\r\n/g,'\n');
  const at=src.indexOf('    return {\n        watch: async (iface, inst, handlers)');
  if(at<0)throw new Error('hu-stub changed');
  src=src.slice(0,at)+`
    const C='de.bmw.infotainment.climate.Climate',lv={},F={heat:['statusSeatHeating','statusSeatHeater','oPFunctionStageSeatHeaterAIC'],cool:['statusSeatClimate','statusSeatClimate','oPFunctionStageSeatClimateAIC']},Q={DR:'Driver',PS:'Passenger',DRR:'DriverRear',PSR:'PassengerRear'};
    const all=()=>{for(const k in F)for(const q in Q)hu.feed(C,F[k][0]+q,{[F[k][1]+q]:k==='cool'&&/R$/.test(q)&&q!=='DR'?15:(lv[k+q]||0)});
      hu.feed('de.bmw.infrastructure.EnvironmentalInformation','ExteriorTemperature',{temperatureExterior:73});
      hu.feed('de.bmw.infotainment.climate.Climate2','statusTemperatureInside',{temperatureInside:60});
      hu.feed('de.bmw.infotainment.vehicle.CDS2','statusSeatOccupancy',{statusSeatOccupyingDR:3,statusSeatOccupyingPS:1,statusSeatOccupyingRLH:3,statusSeatOccupyingRRH:0});
      hu.feed('de.bmw.infrastructure.VehicleCondition','VehicleCondition',{statusConditionVehicle:10});};
    setInterval(all,1000);
    const take=async(p,f,v)=>{for(const k in F)for(const q in Q){const m=/^STUFE_(\\d)$/.exec(v[F[k][2]+Q[q]]);if(m)lv[k+q]=Number(m[1]);}setTimeout(all,300);};
`+src.slice(at).replace('proxy: null, error: null','proxy: {}, error: null').replace('call: no, set: no','call: no, set: take');
 }
 return o.call(this,src,f);
};
