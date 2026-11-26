// Name tables for the Star Map: IAU constellation names, Chinese names, aliases,
// Bayer designations and a small table of places (with IANA time zones).
// Loaded after data/stars.js, constellations.js and deep-sky.js.

// IAU abbreviation -> [English name, genitive]
const IAU = {
  And: ['Andromeda', 'Andromedae'], Ant: ['Antlia', 'Antliae'], Aps: ['Apus', 'Apodis'], Aqr: ['Aquarius', 'Aquarii'], Aql: ['Aquila', 'Aquilae'],
  Ara: ['Ara', 'Arae'], Ari: ['Aries', 'Arietis'], Aur: ['Auriga', 'Aurigae'], Boo: ['Bootes', 'Bootis'], Cae: ['Caelum', 'Caeli'],
  Cam: ['Camelopardalis', 'Camelopardalis'], Cnc: ['Cancer', 'Cancri'], CVn: ['Canes Venatici', 'Canum Venaticorum'], CMa: ['Canis Major', 'Canis Majoris'],
  CMi: ['Canis Minor', 'Canis Minoris'], Cap: ['Capricornus', 'Capricorni'], Car: ['Carina', 'Carinae'], Cas: ['Cassiopeia', 'Cassiopeiae'],
  Cen: ['Centaurus', 'Centauri'], Cep: ['Cepheus', 'Cephei'], Cet: ['Cetus', 'Ceti'], Cha: ['Chamaeleon', 'Chamaeleontis'], Cir: ['Circinus', 'Circini'],
  Col: ['Columba', 'Columbae'], Com: ['Coma Berenices', 'Comae Berenices'], CrA: ['Corona Australis', 'Coronae Australis'], CrB: ['Corona Borealis', 'Coronae Borealis'],
  Crv: ['Corvus', 'Corvi'], Crt: ['Crater', 'Crateris'], Cru: ['Crux', 'Crucis'], Cyg: ['Cygnus', 'Cygni'], Del: ['Delphinus', 'Delphini'],
  Dor: ['Dorado', 'Doradus'], Dra: ['Draco', 'Draconis'], Equ: ['Equuleus', 'Equulei'], Eri: ['Eridanus', 'Eridani'], For: ['Fornax', 'Fornacis'],
  Gem: ['Gemini', 'Geminorum'], Gru: ['Grus', 'Gruis'], Her: ['Hercules', 'Herculis'], Hor: ['Horologium', 'Horologii'], Hya: ['Hydra', 'Hydrae'],
  Hyi: ['Hydrus', 'Hydri'], Ind: ['Indus', 'Indi'], Lac: ['Lacerta', 'Lacertae'], Leo: ['Leo', 'Leonis'], LMi: ['Leo Minor', 'Leonis Minoris'],
  Lep: ['Lepus', 'Leporis'], Lib: ['Libra', 'Librae'], Lup: ['Lupus', 'Lupi'], Lyn: ['Lynx', 'Lyncis'], Lyr: ['Lyra', 'Lyrae'], Men: ['Mensa', 'Mensae'],
  Mic: ['Microscopium', 'Microscopii'], Mon: ['Monoceros', 'Monocerotis'], Mus: ['Musca', 'Muscae'], Nor: ['Norma', 'Normae'], Oct: ['Octans', 'Octantis'],
  Oph: ['Ophiuchus', 'Ophiuchi'], Ori: ['Orion', 'Orionis'], Pav: ['Pavo', 'Pavonis'], Peg: ['Pegasus', 'Pegasi'], Per: ['Perseus', 'Persei'],
  Phe: ['Phoenix', 'Phoenicis'], Pic: ['Pictor', 'Pictoris'], Psc: ['Pisces', 'Piscium'], PsA: ['Piscis Austrinus', 'Piscis Austrini'], Pup: ['Puppis', 'Puppis'],
  Pyx: ['Pyxis', 'Pyxidis'], Ret: ['Reticulum', 'Reticuli'], Sge: ['Sagitta', 'Sagittae'], Sgr: ['Sagittarius', 'Sagittarii'], Sco: ['Scorpius', 'Scorpii'],
  Scl: ['Sculptor', 'Sculptoris'], Sct: ['Scutum', 'Scuti'], Ser: ['Serpens', 'Serpentis'], Sex: ['Sextans', 'Sextantis'], Tau: ['Taurus', 'Tauri'],
  Tel: ['Telescopium', 'Telescopii'], Tri: ['Triangulum', 'Trianguli'], TrA: ['Triangulum Australe', 'Trianguli Australis'], Tuc: ['Tucana', 'Tucanae'],
  UMa: ['Ursa Major', 'Ursae Majoris'], UMi: ['Ursa Minor', 'Ursae Minoris'], Vel: ['Vela', 'Velorum'], Vir: ['Virgo', 'Virginis'], Vol: ['Volans', 'Volantis'],
  Vul: ['Vulpecula', 'Vulpeculae']
};

// Chinese names of the constellations that have line figures (first = preferred).
const CON_ZH = {
  'Orion': ['獵戶座'], 'Ursa Major': ['大熊座'], 'Ursa Minor': ['小熊座'], 'Cassiopeia': ['仙后座', '仙后座'], 'Leo': ['獅子座'], 'Scorpius': ['天蠍座'],
  'Gemini': ['雙子座'], 'Taurus': ['金牛座'], 'Canis Major': ['大犬座'], 'Cygnus': ['天鵝座'], 'Lyra': ['天琴座'], 'Aquila': ['天鷹座'], 'Virgo': ['室女座', '處女座'],
  'Sagittarius': ['人馬座', '射手座'], 'Andromeda': ['仙女座'], 'Perseus': ['英仙座'], 'Pegasus': ['飛馬座'], 'Crux': ['南十字座', '南十字'], 'Centaurus': ['半人馬座'],
  'Aries': ['白羊座', '牡羊座'], 'Bootes': ['牧夫座'], 'Ophiuchus': ['蛇夫座'], 'Corona Borealis': ['北冕座'], 'Draco': ['天龍座'], 'Cepheus': ['仙王座'],
  'Corvus': ['烏鴉座'], 'Triangulum': ['三角座'], 'Lepus': ['天兔座'], 'Columba': ['天鴿座'], 'Canis Minor': ['小犬座'], 'Auriga': ['御夫座'], 'Libra': ['天秤座'],
  'Cancer': ['巨蟹座'], 'Pisces': ['雙魚座'], 'Lupus': ['豺狼座'], 'Puppis': ['船尾座'], 'Vela': ['船帆座'], 'Hydra': ['長蛇座'], 'Serpens': ['巨蛇座']
};

// English nicknames / asterisms -> constellation key (or a custom asterism, see ASTERISMS)
const CON_ALIASES = {
  'big dipper': 'Ursa Major', 'the big dipper': 'Ursa Major', 'plough': 'Ursa Major', 'the plough': 'Ursa Major', 'great bear': 'Ursa Major', 'the great bear': 'Ursa Major',
  'little dipper': 'Ursa Minor', 'the little dipper': 'Ursa Minor', 'little bear': 'Ursa Minor', 'southern cross': 'Crux', 'the southern cross': 'Crux',
  'northern cross': 'Cygnus', 'the swan': 'Cygnus', 'the hunter': 'Orion', 'the lion': 'Leo', 'the scorpion': 'Scorpius', 'the twins': 'Gemini', 'the bull': 'Taurus',
  'the archer': 'Sagittarius', 'archer': 'Sagittarius', 'the virgin': 'Virgo', 'the ram': 'Aries', 'the crab': 'Cancer', 'the scales': 'Libra', 'the fishes': 'Pisces',
  'the dragon': 'Draco', 'lyre': 'Lyra', 'the eagle': 'Aquila', 'the herdsman': 'Bootes', 'boötes': 'Bootes', 'boƶtes': 'Bootes', 'serpent bearer': 'Ophiuchus', 'the charioteer': 'Auriga',
  'great dog': 'Canis Major', 'little dog': 'Canis Minor', 'the hare': 'Lepus', 'the dove': 'Columba', 'the wolf': 'Lupus', 'the ship': 'Vela',
  '北斗七星': 'Ursa Major', '北斗': 'Ursa Major', '大北斗': 'Ursa Major', '小北斗': 'Ursa Minor', '北極星座': 'Ursa Minor', '南十字星': 'Crux', '南十字星座': 'Crux', '北十字': 'Cygnus',
  '射手': 'Sagittarius', '處女': 'Virgo', '室女': 'Virgo', '牡羊': 'Aries', '天蠍': 'Scorpius', '獅子': 'Leo', '雙子': 'Gemini', '金牛': 'Taurus', '天鵝': 'Cygnus',
  '獵戶': 'Orion', '天琴': 'Lyra', '天鷹': 'Aquila', '雙魚': 'Pisces', '巨蟹': 'Cancer', '天秤': 'Libra'
};

// Asterisms (star patterns, not IAU constellations) that can be shown like a constellation.
const ASTERISMS = {
  'Summer Triangle': { zh: ['夏季大三角', '夏季大三角形'], aliases: ['summer triangle', 'the summer triangle'], lines: [['Vega', 'Deneb'], ['Deneb', 'Altair'], ['Altair', 'Vega']], note: 'asterism of Vega, Deneb and Altair' },
  'Winter Triangle': { zh: ['冬季大三角', '冬季大三角形'], aliases: ['winter triangle', 'the winter triangle'], lines: [['Betelgeuse', 'Sirius'], ['Sirius', 'Procyon'], ['Procyon', 'Betelgeuse']], note: 'asterism of Betelgeuse, Sirius and Procyon' },
  "Orion's Belt": { zh: ['獵戶腰帶', '獵戶座腰帶', '參宿三星'], aliases: ["orion's belt", 'orions belt', 'orion belt', 'the belt', 'three kings'], lines: [['Alnitak', 'Alnilam'], ['Alnilam', 'Mintaka']], note: 'asterism of Alnitak, Alnilam and Mintaka' }
};

// Common-name aliases for stars
const STAR_ALIASES = {
  'north star': 'Polaris', 'pole star': 'Polaris', 'polestar': 'Polaris', 'dog star': 'Sirius', 'sirius a': 'Sirius', 'alpha centauri': 'Rigil Kent', 'rigil kentaurus': 'Rigil Kent',
  'rigel kentaurus': 'Rigil Kent', 'toliman': 'Rigil Kent', 'southern cross star': 'Acrux', 'cor leonis': 'Regulus', 'eye of the bull': 'Aldebaran', 'heart of the scorpion': 'Antares',
  'arcturus star': 'Arcturus', 'thuban star': 'Thuban', 'giedi': 'Algedi', 'alkaphrah': 'Kappa Dra', 'kaus meridionalis': 'Kaus Media', 'ras algethi': 'Mu Her', 'rasalgethi': 'Mu Her',
  'dubhe star': 'Dubhe', 'pointers': 'Dubhe', 'castor a': 'Castor', 'gemma': 'Alphecca', 'the north star': 'Polaris'
};

// Chinese names of stars (traditional Chinese star names)
const STAR_ZH = {
  'Sirius': ['天狼星'], 'Canopus': ['老人星', '南極老人星'], 'Arcturus': ['大角星', '大角'], 'Vega': ['織女星', '織女一'], 'Altair': ['牛郎星', '河鼓二'], 'Deneb': ['天津四'],
  'Capella': ['五車二'], 'Procyon': ['南河三'], 'Pollux': ['北河三'], 'Castor': ['北河二'], 'Regulus': ['軒轅十四'], 'Spica': ['角宿一'], 'Antares': ['心宿二', '大火'],
  'Aldebaran': ['畢宿五'], 'Fomalhaut': ['北落師門'], 'Polaris': ['北極星', '勾陳一'], 'Achernar': ['水委一'], 'Rigil Kent': ['南門二'], 'Hadar': ['馬腹一'], 'Acrux': ['十字架二'],
  'Mimosa': ['十字架三'], 'Gacrux': ['十字架一'], 'Dubhe': ['天樞'], 'Merak': ['天璇'], 'Phecda': ['天璣'], 'Megrez': ['天權'], 'Alioth': ['玉衡'], 'Mizar': ['開陽'],
  'Alkaid': ['搖光'], 'Kochab': ['帝星', '北極二'], 'Algol': ['大陵五'], 'Mirfak': ['天船三'], 'Alpheratz': ['壁宿二'], 'Mirach': ['奎宿九'], 'Almach': ['天大將軍一'],
  'Schedar': ['王良四'], 'Caph': ['王良一'], 'Ruchbah': ['閣道三'], 'Enif': ['危宿三'], 'Markab': ['室宿一'], 'Scheat': ['室宿二'], 'Algenib': ['壁宿一'], 'Denebola': ['五帝座一'],
  'Betelgeuse': ['參宿四'], 'Rigel': ['參宿七'], 'Bellatrix': ['參宿五'], 'Saiph': ['參宿六'], 'Alnitak': ['參宿一'], 'Alnilam': ['參宿二'], 'Mintaka': ['參宿三'],
  'Nunki': ['斗宿四'], 'Kaus Australis': ['箕宿三'], 'Shaula': ['尾宿八'], 'Sargas': ['尾宿五'], 'Dschubba': ['房宿三'], 'Graffias': ['房宿四'], 'Eltanin': ['天棓四'],
  'Alphard': ['星宿一'], 'Sadr': ['天津一'], 'Albireo': ['輦道增七'], 'Alphecca': ['貫索四'], 'Diphda': ['土司空'], 'Menkar': ['天囷一'], 'Mira': ['蒭藁增二'],
  'Zubenelgenubi': ['氐宿一'], 'Zubeneschamali': ['氐宿四'], 'Hamal': ['婁宿三'], 'Elnath': ['五車五'], 'Alhena': ['井宿三'], 'Wezen': ['弧矢七'], 'Adhara': ['弧矢一'],
  'Mirzam': ['軍市一'], 'Menkalinan': ['五車三'], 'Alnair': ['鶴一'], 'Peacock': ['孔雀十一'], 'Atria': ['三角形三'], 'Ankaa': ['火鳥六'], 'Miaplacidus': ['南船五'],
  'Avior': ['海石一'], 'Algieba': ['軒轅十二'], 'Alderamin': ['天鉤五', '天鈎五']
};

// Deep-sky objects: catalogue aliases and Chinese names, keyed by DEEP_SKY[].name
const DSO_INFO = {
  'M31': { aliases: ['andromeda galaxy', 'andromeda nebula', 'ngc 224', 'great andromeda galaxy'], zh: ['仙女座星系', '仙女座大星雲', '仙女星系'] },
  'M42': { aliases: ['orion nebula', 'great orion nebula', 'ngc 1976'], zh: ['獵戶座大星雲', '獵戶星雲', '獵戶大星雲'] },
  'M45': { aliases: ['pleiades', 'seven sisters', 'the pleiades', 'subaru', 'the seven sisters'], zh: ['昴宿星團', '昴星團', '七姊妹星團', '七姊妹', '昴宿'] },
  'M13': { aliases: ['hercules cluster', 'great globular cluster in hercules', 'ngc 6205', 'hercules globular cluster'], zh: ['武仙座球狀星團', '武仙座星團'] },
  'M44': { aliases: ['beehive cluster', 'praesepe', 'beehive', 'ngc 2632'], zh: ['蜂巢星團', '鬼宿星團', '鬼星團'] },
  'M7': { aliases: ['ptolemy cluster', "ptolemy's cluster", 'ngc 6475'], zh: ['托勒密星團'] },
  'M8': { aliases: ['lagoon nebula', 'ngc 6523'], zh: ['礁湖星雲', '潟湖星雲'] },
  'M20': { aliases: ['trifid nebula', 'ngc 6514'], zh: ['三裂星雲'] },
  'M27': { aliases: ['dumbbell nebula', 'ngc 6853'], zh: ['啞鈴星雲'] },
  'M57': { aliases: ['ring nebula', 'ngc 6720'], zh: ['環狀星雲', '指環星雲'] },
  'M51': { aliases: ['whirlpool galaxy', 'ngc 5194'], zh: ['渦狀星系', '漩渦星系'] },
  'NGC 869': { aliases: ['double cluster', 'h persei', 'the double cluster', 'double cluster h', 'perseus double cluster'], zh: ['英仙座雙星團', '雙星團'] },
  'NGC 884': { aliases: ['chi persei', 'double cluster chi', 'double cluster χ'], zh: [] },
  'LMC': { aliases: ['large magellanic cloud', 'magellanic cloud'], zh: ['大麥哲倫星雲', '大麥哲倫雲'] },
  'SMC': { aliases: ['small magellanic cloud'], zh: ['小麥哲倫星雲', '小麥哲倫雲'] },
  'NGC 5139': { aliases: ['omega centauri', 'omega cen', 'ω centauri'], zh: ['半人馬座ω星團', '半人馬座歐米加星團', '半人馬座Ω星團'] },
  'M22': { aliases: ['sagittarius cluster', 'ngc 6656'], zh: ['M22球狀星團'] }
};

// Bayer designation of the named stars (used for queries such as "alpha orionis")
const BAYER = {
  Betelgeuse: 'alpha ori', Rigel: 'beta ori', Bellatrix: 'gamma ori', Saiph: 'kappa ori', Alnitak: 'zeta ori', Alnilam: 'epsilon ori', Mintaka: 'delta ori',
  Dubhe: 'alpha uma', Merak: 'beta uma', Phecda: 'gamma uma', Megrez: 'delta uma', Alioth: 'epsilon uma', Mizar: 'zeta uma', Alkaid: 'eta uma',
  Polaris: 'alpha umi', Kochab: 'beta umi', Pherkad: 'gamma umi', Schedar: 'alpha cas', Caph: 'beta cas', Ruchbah: 'delta cas', Segin: 'epsilon cas',
  Regulus: 'alpha leo', Denebola: 'beta leo', Algieba: 'gamma leo', Zosma: 'delta leo', Antares: 'alpha sco', Shaula: 'lambda sco', Sargas: 'theta sco',
  Dschubba: 'delta sco', Graffias: 'beta sco', Pollux: 'beta gem', Castor: 'alpha gem', Alhena: 'gamma gem', Aldebaran: 'alpha tau', Elnath: 'beta tau',
  Alcyone: 'eta tau', Sirius: 'alpha cma', Adhara: 'epsilon cma', Wezen: 'delta cma', Mirzam: 'beta cma', Aludra: 'eta cma', Procyon: 'alpha cmi',
  Deneb: 'alpha cyg', Sadr: 'gamma cyg', Albireo: 'beta cyg', Vega: 'alpha lyr', Altair: 'alpha aql', Tarazed: 'gamma aql', Spica: 'alpha vir',
  Porrima: 'gamma vir', Vindemiatrix: 'epsilon vir', 'Kaus Australis': 'epsilon sgr', Nunki: 'sigma sgr', Alpheratz: 'alpha and', Mirach: 'beta and',
  Almach: 'gamma and', Mirfak: 'alpha per', Algol: 'beta per', Enif: 'epsilon peg', Scheat: 'beta peg', Markab: 'alpha peg', Algenib: 'gamma peg',
  Acrux: 'alpha cru', Mimosa: 'beta cru', Gacrux: 'gamma cru', 'Rigil Kent': 'alpha cen', Hadar: 'beta cen', Menkent: 'theta cen', Hamal: 'alpha ari',
  Sheratan: 'beta ari', Arcturus: 'alpha boo', Izar: 'epsilon boo', Capella: 'alpha aur', Menkalinan: 'beta aur', Canopus: 'alpha car', Achernar: 'alpha eri',
  Fomalhaut: 'alpha psa', Rasalhague: 'alpha oph', Sabik: 'eta oph', Unukalhai: 'alpha ser', Alphecca: 'alpha crb', Eltanin: 'gamma dra', Rastaban: 'beta dra',
  Thuban: 'alpha dra', Alderamin: 'alpha cep', Alphard: 'alpha hya', Diphda: 'beta cet', Menkar: 'alpha cet', Mira: 'omicron cet', Alnair: 'alpha gru',
  Peacock: 'alpha pav', Ankaa: 'alpha phe', Atria: 'alpha tra', Miaplacidus: 'beta car', Avior: 'epsilon car', Suhail: 'lambda vel', Naos: 'zeta pup',
  Zubenelgenubi: 'alpha lib', Zubeneschamali: 'beta lib', Arneb: 'alpha lep', Phact: 'alpha col', 'Cor Caroli': 'alpha cvn', Sadalsuud: 'beta aqr',
  Sadalmelik: 'alpha aqr', 'Deneb Algedi': 'delta cap', Dabih: 'beta cap', Kornephoros: 'beta her'
};
const GREEK = { 'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'ε': 'epsilon', 'ζ': 'zeta', 'η': 'eta', 'θ': 'theta', 'ι': 'iota', 'κ': 'kappa', 'λ': 'lambda', 'μ': 'mu', 'ν': 'nu', 'ξ': 'xi', 'ο': 'omicron', 'π': 'pi', 'ρ': 'rho', 'σ': 'sigma', 'τ': 'tau', 'υ': 'upsilon', 'φ': 'phi', 'χ': 'chi', 'ψ': 'psi', 'ω': 'omega' };

// Places: [names (English first, then Chinese / aliases), latitude, longitude, IANA time zone]
const PLACES = [
  [['Taipei', '台北', '臺北', '台北市', 'taipei city', 'taiwan', '台灣', '臺灣'], 25.03, 121.56, 'Asia/Taipei'],
  [['Kaohsiung', '高雄', '高雄市'], 22.63, 120.30, 'Asia/Taipei'],
  [['Taichung', '台中', '臺中', '台中市'], 24.15, 120.67, 'Asia/Taipei'],
  [['Tainan', '台南', '臺南', '台南市'], 22.99, 120.21, 'Asia/Taipei'],
  [['Hsinchu', '新竹', '新竹市'], 24.81, 120.97, 'Asia/Taipei'],
  [['Hualien', '花蓮', '花蓮市'], 23.98, 121.60, 'Asia/Taipei'],
  [['Taitung', '台東', '臺東'], 22.76, 121.14, 'Asia/Taipei'],
  [['Keelung', '基隆'], 25.13, 121.74, 'Asia/Taipei'],
  [['Alishan', '阿里山'], 23.51, 120.80, 'Asia/Taipei'],
  [['Yushan', 'Jade Mountain', '玉山'], 23.47, 120.96, 'Asia/Taipei'],
  [['Tokyo', '東京'], 35.68, 139.69, 'Asia/Tokyo'],
  [['Osaka', '大阪'], 34.69, 135.50, 'Asia/Tokyo'],
  [['Kyoto', '京都'], 35.01, 135.77, 'Asia/Tokyo'],
  [['Sapporo', '札幌'], 43.06, 141.35, 'Asia/Tokyo'],
  [['Seoul', '首爾', '漢城'], 37.57, 126.98, 'Asia/Seoul'],
  [['Beijing', '北京'], 39.90, 116.41, 'Asia/Shanghai'],
  [['Shanghai', '上海'], 31.23, 121.47, 'Asia/Shanghai'],
  [['Hong Kong', '香港'], 22.32, 114.17, 'Asia/Hong_Kong'],
  [['Singapore', '新加坡'], 1.35, 103.82, 'Asia/Singapore'],
  [['Bangkok', '曼谷'], 13.76, 100.50, 'Asia/Bangkok'],
  [['Manila', '馬尼拉'], 14.60, 120.98, 'Asia/Manila'],
  [['Jakarta', '雅加達'], -6.21, 106.85, 'Asia/Jakarta'],
  [['Delhi', 'New Delhi', '德里', '新德里'], 28.61, 77.21, 'Asia/Kolkata'],
  [['Mumbai', '孟買'], 19.08, 72.88, 'Asia/Kolkata'],
  [['Dubai', '杜拜', '杜拜市'], 25.20, 55.27, 'Asia/Dubai'],
  [['Moscow', '莫斯科'], 55.76, 37.62, 'Europe/Moscow'],
  [['Istanbul', '伊斯坦堡'], 41.01, 28.98, 'Europe/Istanbul'],
  [['Cairo', '開羅'], 30.04, 31.24, 'Africa/Cairo'],
  [['Cape Town', '開普敦'], -33.92, 18.42, 'Africa/Johannesburg'],
  [['Johannesburg', '約翰尼斯堡'], -26.20, 28.05, 'Africa/Johannesburg'],
  [['Nairobi', '奈洛比'], -1.29, 36.82, 'Africa/Nairobi'],
  [['London', '倫敦'], 51.51, -0.13, 'Europe/London'],
  [['Paris', '巴黎'], 48.86, 2.35, 'Europe/Paris'],
  [['Berlin', '柏林'], 52.52, 13.40, 'Europe/Berlin'],
  [['Rome', '羅馬'], 41.90, 12.50, 'Europe/Rome'],
  [['Madrid', '馬德里'], 40.42, -3.70, 'Europe/Madrid'],
  [['Athens', '雅典'], 37.98, 23.73, 'Europe/Athens'],
  [['Reykjavik', '雷克雅維克'], 64.15, -21.94, 'Atlantic/Reykjavik'],
  [['Greenwich', '格林威治'], 51.48, 0.0, 'Europe/London'],
  [['New York', 'NYC', '紐約'], 40.71, -74.01, 'America/New_York'],
  [['Los Angeles', 'LA', '洛杉磯'], 34.05, -118.24, 'America/Los_Angeles'],
  [['San Francisco', '舊金山', '三藩市'], 37.77, -122.42, 'America/Los_Angeles'],
  [['Chicago', '芝加哥'], 41.88, -87.63, 'America/Chicago'],
  [['Seattle', '西雅圖'], 47.61, -122.33, 'America/Los_Angeles'],
  [['Honolulu', '檀香山', '夏威夷'], 21.31, -157.86, 'Pacific/Honolulu'],
  [['Mauna Kea', '毛納基火山', '冒納凱亞'], 19.82, -155.47, 'Pacific/Honolulu'],
  [['Anchorage', '安克拉治'], 61.22, -149.90, 'America/Anchorage'],
  [['Mexico City', '墨西哥城'], 19.43, -99.13, 'America/Mexico_City'],
  [['Sao Paulo', 'São Paulo', '聖保羅'], -23.55, -46.63, 'America/Sao_Paulo'],
  [['Buenos Aires', '布宜諾斯艾利斯'], -34.60, -58.38, 'America/Argentina/Buenos_Aires'],
  [['Santiago', '聖地牙哥(智利)', '聖地牙哥'], -33.45, -70.67, 'America/Santiago'],
  [['Lima', '利馬'], -12.05, -77.04, 'America/Lima'],
  [['Atacama', 'San Pedro de Atacama', '阿塔卡馬'], -22.91, -68.20, 'America/Santiago'],
  [['Sydney', '雪梨', '悉尼'], -33.87, 151.21, 'Australia/Sydney'],
  [['Melbourne', '墨爾本'], -37.81, 144.96, 'Australia/Melbourne'],
  [['Auckland', '奧克蘭'], -36.85, 174.76, 'Pacific/Auckland'],
  [['North Pole', '北極', '北極點'], 90, 0, null],
  [['South Pole', '南極', '南極點'], -90, 0, null],
  [['Equator', '赤道'], 0, 0, null]
];
