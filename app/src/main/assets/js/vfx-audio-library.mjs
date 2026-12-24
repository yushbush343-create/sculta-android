// Original hand-authored parametric SFX recipes. No third-party sound samples or code.
// Techniques: damped modal resonances, band-limited noise, chirps and sparse grains.
const tau=2*Math.PI,clamp=(v,l,h)=>Math.min(h,Math.max(l,v));
const smooth=x=>{x=clamp(x,0,1);return x*x*(3-2*x)};
function random(seed){let x=seed>>>0;return()=>{x=(x+0x6d2b79f5)>>>0;let t=Math.imul(x^x>>>15,1|x);t^=t+Math.imul(t^t>>>7,61|t);return((t^t>>>14)>>>0)/4294967296;}}
const hash=s=>{let h=2166136261;for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0};
const N=(gain,low,high,attack=.02,decay=.8,mod=0,start=0)=>({type:'noise',gain,low,high,attack,decay,mod,start});
const T=(gain,from,to,decay=.5,attack=.005,start=0,mod=0)=>({type:'tone',gain,from,to,decay,attack,start,mod});
const M=(gain,freqs,decay=.4,attack=.003,start=0)=>({type:'modal',gain,freqs,decay,attack,start});
const G=(gain,count,low,high,length=.05,decay=.8,start=0,spread=1,tonal=.2)=>({type:'grains',gain,count,low,high,length,decay,start,spread,tonal});
const P=(id,name,duration,...layers)=>({id,name,duration,layers});
const H=[
P('breath','Behind you: breath',2.8,N(.7,80,1300,.24,1.8,1.6),T(.09,88,61,1,.24),G(.12,7,400,1000,.16,1.2,.2,2,.05)),
P('whisper','Hollow whisper',2.5,N(.8,400,3400,.15,1.5,5.2),N(.22,1300,4700,.05,.8,7),T(.07,130,115,1,.2)),
P('door','Creaking door',2.6,T(.45,170,46,1.8,.08,0,6),M(.24,[87,191,346,610],1,.08),G(.18,10,190,500,.1,1,.05,2,.65)),
P('heartbeat','Irregular heartbeat',2.8,T(.8,66,34,.13,.01,0),T(.5,57,29,.09,.01,.18),T(.8,72,33,.14,.01,1.1),T(.5,58,32,.09,.01,1.28),N(.15,20,180,.1,2)),
P('apparition','Apparition rise',3.4,T(.35,45,210,2.5,.6),T(.2,68,315,2,.75),N(.4,180,1800,1,2.3,2.3),M(.14,[370,619,967],.8,.1,1.8)),
P('scrape','Nails on old plaster',1.8,N(.7,1000,5000,.01,.9,10),G(.5,16,800,3500,.095,.7,0,1.3,.5),T(.16,260,91,.5,.03)),
P('knock','Three distant knocks',2.3,M(.7,[83,150,290],.18),M(.5,[83,150,290],.18,.003,.47),M(.8,[77,147,285],.28,.003,1.2),N(.1,40,400,.003,.3)),
P('sting','Horror sting',1.7,M(.5,[93,97,144,199,310,529],.8),N(.72,700,6000,.003,.16),T(.23,430,53,.28,.005)),
P('static','Haunted radio static',3,N(.55,500,3400,.04,2,12),G(.35,27,90,1400,.065,1.5,0,2.6,.8),T(.08,1180,910,.7,.04,1.1)),
P('chain','Dragging chains',2.7,G(.75,29,450,3300,.09,1.6,0,2.4,.68),M(.25,[422,661,1190,2040],.55,.01,.4),N(.15,160,1000,.1,1.4)),
P('drone','Subterranean dread',3.8,T(.54,36,31,3,.7,0,.8),T(.31,59,47,2.3,.8,0,1.3),N(.28,20,170,.6,2.8)),
P('presence','Invisible presence',3.1,N(.7,70,550,.6,2.1,2.4),T(.15,115,48,2,.3,0,1.1),G(.18,6,180,500,.45,1.8,.5,2,.3))
];
const C=[
P('growl','Low beast growl',2.2,T(.6,80,43,1.3,.12,0,14),N(.46,90,750,.05,1.2,15),M(.17,[182,433,891],.7,.06)),
P('roar','Heavy creature roar',2.7,T(.7,155,62,1.2,.04,0,11),N(.7,160,1800,.1,1.4,8),M(.23,[310,560,1050],.6,.02)),
P('hiss','Serpent hiss',1.8,N(.86,1400,6500,.04,1.2,6),G(.3,10,1200,3500,.1,.7,0,1.6,.04)),
P('chirp','Small creature call',.9,T(.56,620,1440,.14,.02),T(.69,1450,530,.19,.02,.23),N(.13,600,3300,.03,.22)),
P('shriek','Distorted shriek',1.45,T(.6,320,1600,.55,.06,0,21),T(.26,680,2100,.58,.03),N(.38,1300,4800,.02,.45,19)),
P('snarl','Warning snarl',1.1,T(.63,190,64,.23,.02,0,18),G(.43,13,200,1200,.04,.35,0,.65,.45),N(.4,110,1100,.02,.25)),
P('flutter','Wing flutter',1.65,N(.74,150,1600,.07,1.1,17),G(.42,25,230,900,.04,1,0,1.4,.05)),
P('claw','Claw on stone',.85,N(.7,1300,6000,.004,.13),M(.46,[810,1301,2197],.21),G(.35,8,950,2800,.036,.3)),
P('steps','Heavy creature footsteps',2.6,M(.85,[42,73,140],.23),M(.64,[48,87,158],.23,.003,.62),M(.8,[42,76,123],.32,.003,1.49),N(.35,48,580,.002,.6,2)),
P('swarm','Insect swarm',3.4,T(.43,155,188,2,.4,0,24),T(.34,202,134,2,.5,0,31),N(.25,700,3000,.6,2.8,34)),
P('watercall','Aquatic creature pulse',2.9,T(.52,280,64,.42,.07),T(.43,135,240,.44,.06,.96),T(.51,350,85,.48,.06,1.7),N(.17,50,420,.4,2)),
P('bone','Cracking bones',1.2,G(.8,8,400,3500,.035,.8,0,1,.52),M(.52,[140,260,540],.18,.001,.2),N(.34,110,2500,.003,.1))
];
const B=[
P('punch','Body impact',.45,T(.8,118,41,.1,.002),N(.55,90,1700,.002,.065)),
P('kick','Heavy kick',.65,M(.85,[72,107,215],.18),N(.62,120,2360,.002,.12),T(.22,190,65,.13,.005)),
P('slash','Fast blade swipe',.7,N(.85,700,6000,.09,.16),T(.28,640,220,.15,.08),M(.24,[1350,2280],.18,.005,.24)),
P('clash','Blade clash',1.25,M(.9,[390,592,1017,1740,2680],.48),N(.55,1200,6500,.002,.04)),
P('block','Armored block',.8,M(.72,[161,303,730,1271],.24),N(.42,120,2000,.002,.11),G(.3,5,600,2000,.04,.25)),
P('parry','Clean parry',.95,M(.84,[780,1190,1800,2841],.29),T(.25,330,1280,.19,.002),N(.33,1600,6500,.002,.05)),
P('combo','Rapid hit combo',1.4,M(.7,[90,190,440],.12),M(.58,[106,240,400],.13,.003,.22),M(.85,[75,155,310],.18,.003,.52),N(.35,100,2300,.02,.6,8)),
P('charge','Charge windup',1.7,T(.47,88,520,.9,.25),N(.6,120,2300,.21,1.1,6),M(.28,[410,710,1160],.3,.004,1.3)),
P('heavy','Ground heavy impact',1.7,T(.84,57,22,.42,.003),N(.68,30,1000,.004,.36),G(.32,14,100,900,.09,.65,0,1.2)),
P('dash','Combat dash',.85,N(.8,240,4100,.08,.24),T(.24,130,440,.2,.08),G(.22,8,600,1800,.07,.4)),
P('shield','Shield deflect',1.2,M(.76,[174,470,980,1880],.35),N(.55,100,4400,.002,.08),T(.17,850,180,.28,.015)),
P('land','Hard landing',.95,T(.74,80,32,.18,.002),G(.58,14,150,1150,.06,.65),N(.3,40,500,.01,.3))
];
const X=[
P('blast','Broad blast',3.4,T(.9,75,23,.7),N(.65,20,1200,.003,.8),N(.65,1200,6000,.001,.065),G(.25,22,100,1100,.12,1.7)),
P('pop','Small pop',.36,T(.65,190,45,.07),N(.8,250,5600,.001,.045)),
P('debris','Debris burst',2.9,M(.65,[44,80,159],.7),G(.7,35,80,1200,.14,1.6,0,2.5,.45),N(.33,70,950,.015,.7)),
P('shockwave','Sub shockwave',2.4,T(.91,45,16,.73),N(.35,16,150,.02,1.4),T(.16,115,38,.35,.005)),
P('distant','Distant boom',3.8,T(.64,48,22,1.2,.03),N(.62,20,260,.08,1.8),M(.2,[31,56,89],1.3,.1)),
P('implosion','Implosion',2.2,T(.64,33,210,.95,.15),N(.7,35,2200,.25,.85,4),T(.9,120,25,.15,.002,1.52)),
P('chain','Chain detonations',3.2,T(.73,89,27,.27),N(.55,100,1400,.003,.18),T(.57,113,38,.24,.003,.76),T(.83,57,22,.5,.003,1.52),G(.35,25,120,2100,.08,1.6)),
P('glass','Glass rupture',1.7,N(.74,1000,7200,.002,.1),G(.65,39,1600,4700,.09,.8,0,1.4,.8),M(.33,[1140,1730,2810],.32)),
P('eruption','Eruption',3.8,N(.76,30,800,.3,2.1,2.8),T(.65,39,22,2,.2),G(.45,28,250,1700,.16,2,0,3.2)),
P('airburst','Pressure air burst',1.3,N(.8,180,4800,.004,.12),T(.55,190,52,.25),N(.3,50,370,.01,.45)),
P('crater','Crater impact',2.5,T(.86,68,18,.6),M(.42,[35,51,87,144],.9),G(.45,23,110,850,.11,1.4,.15,2)),
P('energy','Charged explosion',2.7,T(.62,570,128,.4),N(.64,120,5300,.004,.23),T(.79,97,23,.6,.004,.1),G(.3,17,700,2900,.07,1.4))
];
const E=[
P('flame','Flame flicker',2.8,N(.66,60,1500,.12,1.9,4.1),G(.42,28,500,2800,.07,1.8,0,2.5,.08)),
P('fire','Fire rush',1.9,N(.74,90,2100,.17,1.1,2.2),T(.43,170,60,.5,.05),G(.28,22,380,1900,.07,1.2)),
P('ice','Ice frost',2.4,M(.31,[1021,1640,2685],.8,.025),G(.68,21,1050,4400,.12,1.7,0,2.2,.72),N(.26,450,2200,.1,1.4)),
P('freeze','Flash freeze',1.4,N(.66,2200,6500,.1,.3),T(.54,960,170,.35,.03),M(.48,[700,1180,2040],.38,.004,.45)),
P('water','Water stream',3.2,N(.61,450,3100,.22,2.4,6),G(.36,72,450,2600,.04,2.1,0,3,.36)),
P('splash','Water splash',1.45,N(.8,250,5400,.002,.19),G(.61,32,270,2200,.08,.8,0,1.2,.55),T(.25,220,66,.3)),
P('earth','Earth grinding',2.8,N(.76,40,750,.12,1.8,6),G(.5,32,100,700,.09,1.6,0,2.6,.15)),
P('stone','Stone breaking',1.25,M(.68,[90,148,255,462],.26),G(.68,17,110,1100,.07,.78),N(.43,75,1700,.002,.11)),
P('lightning','Lightning arc',1.9,N(.77,1200,7000,.003,.22,23),T(.45,100,58,.45,.003,0,51),G(.49,32,1000,3800,.045,1.3,0,1.6)),
P('gust','Elemental wind gust',2.3,N(.72,110,2500,.3,1.5,1.2),T(.18,65,160,.65,.4),G(.16,12,250,1100,.13,1.4)),
P('steam','Hot steam jet',2.9,N(.8,1100,6500,.14,2.1,4),N(.27,200,650,.1,1.6,9),G(.23,11,900,2600,.15,1.5)),
P('lava','Lava bubbling',3.5,G(.7,24,45,320,.16,2.5,0,3.2,.8),N(.43,25,440,.24,2.5,2),T(.18,45,32,2,.4))
];
const A=[
P('heal','Healing chime',2.2,M(.65,[392,587,783,1175],.7,.05),T(.32,523,784,.5,.11,.2),G(.28,8,800,1600,.16,1.1,0,1.7,.95)),
P('portal','Portal open',3.4,T(.57,95,420,2.7,.5),T(.26,142,630,2.3,.7),N(.36,150,1700,.7,2.1,3),M(.2,[460,780,1320],.5,.05,1.8)),
P('curse','Dark curse',2.5,T(.48,91,42,1.6,.1,0,7),T(.36,147,79,1.4,.15,0,5),N(.47,210,2800,.12,1.2,9)),
P('sparkle','Glitter',1.5,G(.7,22,950,3400,.1,1,0,1.3,.92),M(.27,[880,1320,1760],.5,.02)),
P('summon','Summon pulse',2.9,T(.56,75,380,1.8,.3),M(.37,[220,330,440,660],.8,.1,1.25),N(.25,80,1000,.2,1.7,3)),
P('rune','Rune activate',1.4,M(.56,[220,369,587,880],.5,.02),T(.38,275,1000,.32,.06,.13),G(.22,6,700,1800,.06,.7)),
P('shield','Arcane barrier',2.4,T(.45,164,130,1.6,.22,0,10),M(.45,[260,390,625,1040],.7,.05),N(.3,400,1900,.12,1.6,12)),
P('teleport','Teleport blink',.9,T(.68,350,1450,.15,.018),T(.56,1200,230,.12,.003,.3),N(.34,800,4800,.015,.2)),
P('enchant','Enchant item',2.8,M(.58,[440,659,880,1318],1,.08),G(.42,14,1300,2300,.16,1.7,0,2.6,.96),T(.18,220,330,1,.3)),
P('spell','Spell release',1.2,T(.6,210,510,.18,.07),N(.67,300,4400,.04,.24),M(.3,[620,940,1500],.3,.005,.2)),
P('drain','Energy drain',2.6,T(.59,250,64,1.6,.18,0,7),N(.45,190,2500,.3,1.5,4),T(.21,360,105,1.2,.22)),
P('dispel','Magic dispel',1.6,G(.56,18,450,3100,.11,.78,0,1.3,.65),T(.59,650,108,.38,.006),N(.31,900,4100,.02,.22))
];
const S=[
P('laser','Synth energy pulse',.85,T(.72,1450,210,.18,.012),T(.36,760,95,.23),N(.24,1500,5200,.004,.11)),
P('servo','Servo motor',1.5,T(.55,85,220,.8,.1,0,32),T(.24,170,440,.7,.1,0,25),G(.25,10,400,1800,.04,1)),
P('scanner','Scanner sweep',1.9,T(.58,240,1300,1.1,.14,0,9),N(.3,1000,3800,.05,1.2,11),M(.19,[960,1435],.2,.02,1.5)),
P('powerup','Reactor start',3.4,T(.67,42,128,2.4,.4,0,12),T(.36,84,256,2.4,.6),N(.42,80,1300,.45,2.1,7)),
P('shutdown','Power collapse',2.2,T(.68,185,31,1.4,.1,0,9),T(.26,370,55,.9,.05),N(.21,100,1300,.15,.8)),
P('alarm','Warning signal',2.5,T(.57,780,780,.16,.015),T(.57,620,620,.16,.015,.3),T(.57,780,780,.16,.015,.6),T(.57,620,620,.16,.015,.9),T(.57,780,780,.16,.015,1.2)),
P('warp','Warp sweep',2.8,T(.63,120,1800,1.3,.5),T(.3,180,2000,1.2,.6),N(.45,300,4200,.35,1.3,2.8)),
P('drone','Machine drone',3.8,T(.41,58,56,3,.6,0,4),T(.29,116,113,3,.6,0,6),N(.35,50,550,.6,2.8,6)),
P('glitch','Data glitch',1.15,G(.72,32,250,4200,.028,.8,0,1,.82),N(.29,1200,6500,.005,.55,35),T(.22,500,30,.12,.002,.65)),
P('pulse','Sensor ping',1.25,M(.61,[440,880,1760],.25),T(.45,600,480,.29,.006,.52),N(.14,350,2200,.005,.13)),
P('field','Force field',2.9,T(.54,130,140,2.1,.2,0,26),T(.26,260,278,1.8,.3,0,18),N(.36,300,1400,.25,2.2,22)),
P('metal','Robotic latch',1.1,M(.74,[368,726,1401,2410],.22),G(.56,7,850,2500,.05,.5,0,.75,.64),T(.23,150,60,.1,.004,.4))
];
const V=[
P('rain','Rain on ground',3.8,G(.62,140,650,2900,.036,2.7,0,3.6,.28),N(.43,500,3500,.2,3,3)),
P('roofrain','Rain on metal roof',3.8,G(.65,125,500,1700,.055,2.9,0,3.6,.76),M(.19,[180,320,630],1.5,.4),N(.32,150,1800,.25,2.6,5)),
P('wind','Wind through valley',3.8,N(.74,35,1000,.55,2.8,1.1),T(.17,64,100,2,.7),N(.22,500,1800,.5,2.6,2.8)),
P('forest','Forest rustle',3.6,N(.65,640,3300,.35,2.5,2.8),G(.38,33,500,2100,.08,2.2,0,3.3,.13)),
P('snow','Snow drift',3.6,N(.67,70,720,.6,2.7,.7),G(.28,18,300,1100,.12,2.4,0,3.2,.12)),
P('thunder','Rolling thunder',3.8,T(.64,47,21,1.6,.18),N(.73,20,500,.08,1.9,2),M(.28,[31,56,87],1.7,.22,.28)),
P('wave','Ocean wave',3.8,N(.72,150,2800,.7,2.5,1.6),N(.45,1200,6000,1.2,1.6,5),T(.12,82,35,1.3,.6)),
P('cave','Cave droplets',3.7,G(.65,11,440,1400,.17,2.5,0,3.4,.94),M(.28,[110,260,495],1.6,.25),N(.16,35,270,.4,2.5)),
P('river','River flow',3.8,N(.61,250,2200,.4,3,7.2),G(.29,88,320,1600,.065,2.7,0,3.5,.32)),
P('embers','Campfire embers',3.8,G(.65,54,500,3200,.035,2.9,0,3.6,.28),N(.4,60,1150,.17,3,3.8)),
P('dust','Dusty wind',3.2,N(.65,180,2800,.35,2.2,1.4),G(.34,31,250,1200,.11,2,0,3,.08)),
P('fog','Fog ambience',3.9,N(.66,25,490,.75,3,.8),T(.21,41,55,2.7,.8),N(.18,600,1200,.5,2.3,1.7))
];
const F=[
P('boot','Boot on dry gravel',.72,G(.63,21,160,1900,.026,.42,0,.52,.1),M(.6,[88,150,247],.13),N(.4,140,2100,.003,.12)),
P('woodstep','Footstep on wood',.66,M(.77,[71,133,253,465],.12),N(.39,70,1400,.003,.08),G(.23,6,220,950,.027,.22)),
P('wetstep','Wet footstep',.84,T(.6,126,43,.14),G(.65,19,220,1700,.045,.52,0,.62,.55),N(.37,150,2400,.004,.13)),
P('fabric','Cloth rustle',1.4,N(.75,500,4500,.08,.9,7.8),G(.3,22,450,1800,.07,.8,0,1.1,.08)),
P('paper','Paper tear',.95,N(.66,900,6400,.025,.28,24),G(.55,22,750,2500,.036,.6,0,.75,.22)),
P('leather','Leather creak',1.4,T(.49,380,160,.6,.05,0,22),N(.47,180,2100,.05,.72,10),G(.29,8,200,880,.09,.6)),
P('lock','Lock click',.58,M(.65,[530,970,1830],.13),G(.51,4,900,2400,.03,.28),M(.58,[280,610,1210],.2,.003,.22)),
P('hinge','Metal hinge',1.5,T(.47,410,80,.7,.05,0,14),M(.36,[266,1430,2200],.37,.07),N(.43,300,3100,.04,.72)),
P('glass','Glass clink',1.3,M(.77,[790,1140,1930,3500],.45),G(.36,4,1300,3300,.05,.4,0,.45,.87)),
P('drop','Object drop',.9,M(.68,[156,300,627,1190],.23,.003,.1),N(.44,200,2800,.005,.14,.08),M(.4,[120,241,520],.16,.003,.34)),
P('zip','Zipper pull',1.1,G(.74,42,300,2500,.02,.7,0,.95,.64),N(.38,400,3900,.06,.72,27)),
P('brush','Hand brush across surface',1.8,N(.78,700,4400,.14,1.2,3.4),G(.29,20,350,2100,.09,.9,0,1.5,.08))
];
const U=[
P('click','Soft selection click',.16,T(.56,970,740,.045,.003),N(.23,1400,4200,.001,.025)),
P('confirm','Confirm double tone',.48,M(.54,[440,880],.11),M(.63,[659,1318],.18,.004,.13)),
P('cancel','Cancel descending',.44,T(.53,620,195,.14,.004),N(.21,600,2600,.003,.06)),
P('error','Error pulse',.55,T(.51,175,170,.1,.008),T(.47,155,150,.11,.008,.16),N(.15,200,1600,.004,.12)),
P('open','Panel open',.43,T(.46,245,760,.12,.025),N(.3,800,3200,.03,.1)),
P('close','Panel close',.4,T(.45,680,230,.12,.02),N(.25,500,1800,.015,.08)),
P('toggle','Toggle switch',.22,M(.53,[380,710,1490],.06),N(.28,1000,3500,.002,.035)),
P('hover','Hover cue',.18,T(.4,720,820,.06,.015),M(.22,[1500,2300],.06,.01)),
P('slider','Slider step',.18,T(.45,410,460,.05,.004),N(.28,600,1800,.002,.04)),
P('notification','Notification chime',.78,M(.56,[440,880,1320],.18),M(.59,[554,1108,1662],.27,.008,.19)),
P('success','Completion chime',1.2,M(.45,[523,1046],.16,.005),M(.48,[659,1318],.18,.005,.18),M(.61,[784,1568],.4,.01,.37)),
P('warning','Warning chime',.86,M(.48,[330,660,990],.15),M(.53,[310,620,930],.2,.007,.22),N(.16,500,2800,.01,.24))
];

const group=(category,items)=>items.map(p=>({...p,id:category+'-'+p.id,category}));
const freeze=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){Object.values(o).forEach(freeze);Object.freeze(o);}return o};
export const AUDIO_PRESETS=freeze([...group('horror',H),...group('creatures',C),...group('combat',B),...group('explosions',X),...group('elemental',E),...group('magic',A),...group('sci-fi',S),...group('environment',V),...group('foley',F),...group('ui',U)]);
const byId=new Map(AUDIO_PRESETS.map(p=>[p.id,p]));
export function getAudioPreset(id){if(!byId.has(id))throw new RangeError('Unknown audio preset');return structuredClone(byId.get(id))}
const number=(v,a,b,name)=>{if(!Number.isFinite(v)||v<a||v>b)throw new RangeError('Invalid '+name);return v};
const freq=(v,name)=>number(v,0,8000,name);
const coeff=(hz,rate)=>1-Math.exp(-tau*Math.min(hz,.42*rate)/rate);
const envelope=(t,l,span)=>smooth(t/l.attack)*Math.exp(-t/l.decay)*smooth((span-t)/Math.min(.05,span*.25));
function validate(p){
 if(!p||!Array.isArray(p.layers)||!p.layers.length||p.layers.length>24)throw new TypeError('Invalid audio preset layers');
 number(p.duration,.05,4,'duration');
 for(const l of p.layers){
  if(!l||!['noise','tone','modal','grains'].includes(l.type))throw new TypeError('Invalid voice type');
  number(l.gain,0,2,'gain'); number(l.start,0,4,'start');number(l.decay,.001,8,'decay');
  if(l.type!=='grains')number(l.attack,.001,4,'attack');
  if(l.type==='tone'||l.type==='noise')number(l.mod,0,60,'modulation');
  if(l.type==='tone'){freq(l.from,'frequency');freq(l.to,'frequency');}
  if(l.type==='noise'||l.type==='grains'){freq(l.low,'cutoff');freq(l.high,'cutoff');if(l.low>l.high)throw new RangeError('Reversed frequency range');}
  if(l.type==='modal'){if(!Array.isArray(l.freqs)||!l.freqs.length||l.freqs.length>8)throw new TypeError('Invalid resonances');l.freqs.forEach(f=>freq(f,'resonance'));}
  if(l.type==='grains'){if(!Number.isInteger(l.count))throw new TypeError('Invalid grain count');number(l.count,1,160,'grain count');number(l.length,.005,.6,'grain length');number(l.spread,0,4,'grain spread');number(l.tonal,0,1,'tonal mix');}
 }
}
export const AUDIO_LAYER_FIELDS=freeze({
 noise:['gain','start','attack','decay','low','high','mod'],
 tone:['gain','start','attack','decay','from','to','mod'],
 modal:['gain','start','attack','decay','freqs'],
 grains:['gain','start','decay','count','low','high','length','spread','tonal']
});
export const AUDIO_FIELD_LABELS=freeze({gain:'Gain',start:'Start (s)',attack:'Attack (s)',decay:'Decay (s)',low:'Low frequency (Hz)',high:'High frequency (Hz)',mod:'Modulation (Hz)',from:'Start frequency (Hz)',to:'End frequency (Hz)',freqs:'Resonant frequencies (Hz)',count:'Grain count',length:'Grain duration (s)',spread:'Grain spread (s)',tonal:'Tonal fraction'});
export function normalizeAudioPreset(input){
 const preset=typeof input==='string'?getAudioPreset(input):input;
 validate(preset);
 const str=(v,d,limit)=>typeof v==='string'?v.slice(0,limit):d;
 return {id:str(preset.id,'custom',80),name:str(preset.name,'Custom sound',100),category:str(preset.category,'custom',40),duration:preset.duration,
  layers:preset.layers.map(l=>({type:l.type,...Object.fromEntries(AUDIO_LAYER_FIELDS[l.type].map(k=>[k,Array.isArray(l[k])?[...l[k]]:l[k]]))}))};
}
export function renderAudioPreset(preset,{sampleRate=22050,seed=1}={}){
 preset=normalizeAudioPreset(preset);
 number(sampleRate,8000,48000,'sample rate');number(seed,0,0xffffffff,'seed');if(!Number.isInteger(sampleRate)||!Number.isInteger(seed))throw new RangeError('Integer sample rate and seed required');
 const n=Math.ceil(preset.duration*sampleRate),out=new Float32Array(n),randomSource=random(seed^hash(preset.id??'custom'));
 for(const l of preset.layers){
  const begin=Math.min(n,Math.round(l.start*sampleRate)),span=(n-begin)/sampleRate,phase=randomSource()*tau;
  if(span<=0||!l.gain)continue;
  if(l.type==='grains'){
   for(let j=0;j<l.count;j++){
    const start=begin+Math.floor(randomSource()*Math.min(span,l.spread)*sampleRate),length=l.length*(.6+.8*randomSource()),f=Math.min(.42*sampleRate,l.low+(l.high-l.low)*randomSource()),gain=l.gain*(.3+.7*randomSource())*Math.exp(-(start-begin)/sampleRate/l.decay);
    let filter=0;const k=coeff(Math.max(80,f*.55),sampleRate),last=Math.min(n,start+Math.ceil(length*sampleRate));
    for(let i=start;i<last;i++){const t=(i-start)/sampleRate,w=randomSource()*2-1;filter+=k*(w-filter);
     const env=smooth(t/.002)*Math.exp(-t/(length*.22))*smooth((length-t)/Math.min(.012,length*.3));
     out[i]+=gain*env*((1-l.tonal)*(w-filter)+l.tonal*Math.sin(tau*f*t*(1-.27*t/length)+phase));
    }
   }continue;
  }
  let low=0,high=0;
  const kl=coeff(l.low??100,sampleRate),kh=coeff(l.high??1000,sampleRate);
  const from=Math.min(.42*sampleRate,l.from??0),to=Math.min(.42*sampleRate,l.to??0);
  const modes=(l.freqs??[]).map((f,i)=>[Math.min(.42*sampleRate,f),1/(i+1),randomSource()*tau]);
  for(let i=begin;i<n;i++){
   const t=(i-begin)/sampleRate,env=envelope(t,l,span),mod=l.mod?(.66+.34*Math.sin(tau*l.mod*t+phase)):1;
   let value=0;
   if(l.type==='tone')value=Math.sin(tau*(from*t+(to-from)*t*t/(2*span))+phase);
   else if(l.type==='noise'){const w=randomSource()*2-1;low+=kl*(w-low);high+=kh*(w-high);value=high-low;}
   else {for(const [f,a,q] of modes)value+=a*Math.sin(tau*f*t+q)*Math.exp(-t*f/6500/l.decay);}
   out[i]+=value*env*mod*l.gain;
  }
 }
 let peak=0,dc=0;const dcCoef=coeff(10,sampleRate);
 for(let i=0;i<n;i++){dc+=dcCoef*(out[i]-dc);out[i]=Math.tanh(out[i]-dc)*smooth(i/(sampleRate*.003))*smooth((n-1-i)/(sampleRate*.018));peak=Math.max(peak,Math.abs(out[i]));}
 // Never turn a quiet edit into a loud one: normalization is attenuation-only.
 const gain=peak>.77?.77/peak:1;
 for(let i=0;i<n;i++)out[i]*=gain;
 return out;
}
