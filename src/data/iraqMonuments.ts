// Auto-imported from Alqami iOS (Alqami-build-89.ipa)
export interface IraqMonument {
  id: string;
  nameAr: string;
  nameEn: string;
  summaryAr: string;
  summaryEn: string;
  latitude: number;
  longitude: number;
  imageURL?: string;
  isWorldHeritage: boolean;
  height?: number;
  footprint?: [number, number];
  photo?: string | null;
}

export interface MuseumRoom {
  id: string;
  kind: string;
  sensory?: string[];
  name: { ar: string; en: string };
  x: number;
  y: number;
  w: number;
  h: number;
  prefixes?: string[];
}

export interface MuseumFloor {
  id: string;
  name: { ar: string; en: string };
  width: number;
  height: number;
  rooms: MuseumRoom[];
}

export const IRAQ_MONUMENTS: IraqMonument[] = [
  {
    "id": "Q200200",
    "nameAr": "آشور",
    "nameEn": "Assur",
    "summaryAr": "بلدة في شمال العراق",
    "summaryEn": "archaeological site in Iraq, former capital of Assyria",
    "latitude": 35.456667,
    "longitude": 43.2625,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Ashur%20%28Qal%27at%20Sherqat%29-115188.jpg?width=800",
    "isWorldHeritage": true,
    "height": 20,
    "footprint": [
      74.8,
      38
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Ashur_%28Qal%27at_Sherqat%29-115188.jpg"
  },
  {
    "id": "Q466614",
    "nameAr": "مملكة الحضر",
    "nameEn": "Hatra",
    "summaryAr": "حضارة عربية قبل الميلاد",
    "summaryEn": "ancient city in northern Iraq",
    "latitude": 35.588056,
    "longitude": 42.718333,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Hatra%20ruins.jpg?width=800",
    "isWorldHeritage": true,
    "height": 20,
    "footprint": [
      34.3,
      4.3
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Hatra_ruins.jpg"
  },
  {
    "id": "Q170047",
    "nameAr": "سامراء",
    "nameEn": "Samarra",
    "summaryAr": "مدينة عراقية",
    "summaryEn": "city in Iraq",
    "latitude": 34.1959,
    "longitude": 43.88568,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/The%20spiral%20minaret%20in%20Samarra.jpg?width=800",
    "isWorldHeritage": true,
    "height": 52,
    "footprint": [
      32.5,
      31.9
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:The_spiral_minaret_in_Samarra.jpg"
  },
  {
    "id": "Q334716",
    "nameAr": "جامع الإمام الأعظم",
    "nameEn": "Abu Hanifa Mosque",
    "summaryAr": "مسجد يقع في بغداد عند قبر أبي حنيفة",
    "summaryEn": "mosque",
    "latitude": 33.371981,
    "longitude": 44.358406,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/%D9%85%D8%AF%D8%AE%D9%84%20%D8%AC%D8%A7%D9%85%D8%B9%20%D8%A7%D9%84%D8%A5%D9%85%D8%A7%D9%85%20%D8%A7%D9%84%D8%A3%D8%B9%D8%B8%D9%85.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      27.8,
      22
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:%D9%85%D8%AF%D8%AE%D9%84_%D8%AC%D8%A7%D9%85%D8%B9_%D8%A7%D9%84%D8%A5%D9%85%D8%A7%D9%85_%D8%A7%D9%84%D8%A3%D8%B9%D8%B8%D9%85.jpg"
  },
  {
    "id": "Q3250647",
    "nameAr": "العتبة العباسية",
    "nameEn": "Al Abbas Mosque",
    "summaryAr": "مرقد ديني يحتوي قبر العباس بن علي بن أبي طالب",
    "summaryEn": "shrine of Abbas ibn Ali in Karbala, Iraq",
    "latitude": 32.617189,
    "longitude": 44.036217,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/%D8%A7%D9%84%D8%B9%D8%AA%D8%A8%D8%A9%20%D8%A7%D9%84%D8%B9%D8%A8%D8%A7%D8%B3%D9%8A%D8%A91.jpg?width=800",
    "isWorldHeritage": false,
    "height": 44,
    "footprint": [
      100.1,
      133.3
    ],
    "photo": null
  },
  {
    "id": "Q309484",
    "nameAr": "العتبة العسكرية المقدسة",
    "nameEn": "Al-Askari Shrine",
    "summaryAr": "مجموعة من المباني التاريخية الدينية في مدينة سامراء العراقية",
    "summaryEn": "religious historical complex in Samarra, Iraq",
    "latitude": 34.198889,
    "longitude": 43.873611,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Samarra%20-%20Oct%202018%2001.jpg?width=800",
    "isWorldHeritage": false,
    "height": 68,
    "footprint": [
      105.7,
      106.8
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Samarra_-_Oct_2018_01.jpg"
  },
  {
    "id": "Q154116",
    "nameAr": "العتبة الكاظمية المقدسة",
    "nameEn": "Al-Kadhimiya Mosque",
    "summaryAr": "مقام ومرقد الإمام موسى الكاظم وحفيده الإمام محمد الجواد",
    "summaryEn": "shrine mosque of Imams Musa al-Kadhim and Muhammad al-Jawad in Kadhimiya, Baghdad",
    "latitude": 33.37997,
    "longitude": 44.33796,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/%D8%A7%D9%84%D8%B9%D8%AA%D8%A8%D8%A9%20%D8%A7%D9%84%D9%83%D8%A7%D8%B8%D9%85%D9%8A%D8%A9%20%284%29.jpg?width=800",
    "isWorldHeritage": false,
    "height": 58,
    "footprint": [
      106.7,
      107.9
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:%D8%A7%D9%84%D8%B9%D8%AA%D8%A8%D8%A9_%D8%A7%D9%84%D9%83%D8%A7%D8%B8%D9%85%D9%8A%D8%A9_%284%29.jpg"
  },
  {
    "id": "Q625134",
    "nameAr": "بورسيبا",
    "nameEn": "Borsippa",
    "summaryAr": "آثار عراقية قديمة (بابلية)",
    "summaryEn": "ancient Babylonian city",
    "latitude": 32.391997,
    "longitude": 44.341689,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Ruins%20of%20the%20ziggurat%20and%20temple%20of%20the%20god%20Nabu%20at%20Borsippa%2C%20Babel%20Governorate%2C%20Iraq.%206th%20century%20BC.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      32.3,
      13.8
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Ruins_of_the_ziggurat_and_temple_of_the_god_Nabu_at_Borsippa%2C_Babel_Governorate%2C_Iraq._6th_century_BC.jpg"
  },
  {
    "id": "Q192541",
    "nameAr": "قطيسفون",
    "nameEn": "Ctesiphon",
    "summaryAr": "وهي عاصمة أمبراطورية الساسانيين وكانت تعرف ساسپايى وتعني عاصمة الساسانيين",
    "summaryEn": "capital of the Iranian empire in the Parthian and Sasanian eras in present Iraq",
    "latitude": 33.093611,
    "longitude": 44.580833,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Ctesiphon.jpg?width=800",
    "isWorldHeritage": false,
    "height": 37,
    "footprint": [
      71.2,
      56.9
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Ctesiphon.jpg"
  },
  {
    "id": "Q622719",
    "nameAr": "زقورة عقرقوف",
    "nameEn": "Dur-Kurigalzu",
    "summaryAr": "",
    "summaryEn": "Archaeological site in Iraq",
    "latitude": 33.35372,
    "longitude": 44.20229,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/The%20ziggurat%20at%20Aqar%20Quf.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      32.6,
      13
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:The_ziggurat_at_Aqar_Quf.jpg"
  },
  {
    "id": "Q285788",
    "nameAr": "إيتيمينانكي",
    "nameEn": "Etemenanki",
    "summaryAr": "",
    "summaryEn": "ruined ziggurat",
    "latitude": 32.536389,
    "longitude": 44.420833,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Etemenanki%20Berlin.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      28.5,
      23.1
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Etemenanki_Berlin.jpg"
  },
  {
    "id": "Q3906396",
    "nameAr": "مسجد الكوفة",
    "nameEn": "Great Mosque of Kufa",
    "summaryAr": "مسجد يقع في الكوفة، العراق",
    "summaryEn": "historic mosque in Kufa, Iraq — home to the mihrab of Imam Ali and the shrines of Muslim ibn Aqil and Hani ibn Urwah",
    "latitude": 32.028611,
    "longitude": 44.400833,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Kufa%20Mosque%20%284%29.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      31.3,
      13.7
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Kufa_Mosque_%284%29.jpg"
  },
  {
    "id": "Q593115",
    "nameAr": "المسجد الجامع في سامراء",
    "nameEn": "Great Mosque of Samarra",
    "summaryAr": "مسجد عراقي قديم بني في سامراء ( 848 - 851)",
    "summaryEn": "mosque in Iraq",
    "latitude": 34.206195,
    "longitude": 43.87985,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Samara%20spiralovity%20minaret%20rijen1973.jpg?width=800",
    "isWorldHeritage": false,
    "height": 52,
    "footprint": [
      32.5,
      31.9
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Samara_spiralovity_minaret_rijen1973.jpg"
  },
  {
    "id": "Q5599605",
    "nameAr": "الجامع الكبير النوري",
    "nameEn": "Great Mosque of al-Nuri",
    "summaryAr": "مسجد يقع في الموصل، العراق",
    "summaryEn": "mosque in Iraq",
    "latitude": 36.343193,
    "longitude": 43.126872,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Great%20Mosque%20of%20al-Nuri%20%28Mosul%29%2C%202020.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      36.7,
      29.7
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Great_Mosque_of_al-Nuri_%28Mosul%29%2C_2020.jpg"
  },
  {
    "id": "Q838359",
    "nameAr": "العتبة العلوية المقدسة",
    "nameEn": "Imam Ali Mosque",
    "summaryAr": "مرقد الإمام علي بن أبي طالب عليه السلام",
    "summaryEn": "shrine of Ali ibn Abi Talib in Najaf, Iraq",
    "latitude": 31.996111,
    "longitude": 44.314167,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Meshed%20ali%20usnavy%20%28PD%29.jpg?width=800",
    "isWorldHeritage": false,
    "height": 60,
    "footprint": [
      104.1,
      105.2
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Meshed_ali_usnavy_%28PD%29.jpg"
  },
  {
    "id": "Q773704",
    "nameAr": "العتبة الحسينية المقدسة",
    "nameEn": "Imam Husayn Mausoleum",
    "summaryAr": "مسجد تاريخي ومرقد الإمام الحسين",
    "summaryEn": "burial site of Husayn ibn Ali, the third Imam of Islam, in the city of Karbala, Iraq",
    "latitude": 32.616389,
    "longitude": 44.0325,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Kerbela.JPG?width=800",
    "isWorldHeritage": false,
    "height": 57,
    "footprint": [
      252,
      168.1
    ],
    "photo": null
  },
  {
    "id": "Q188395",
    "nameAr": "نفر",
    "nameEn": "Nippur",
    "summaryAr": "مستوطنة في العراق",
    "summaryEn": "ancient city in modern day Iraq",
    "latitude": 32.126111,
    "longitude": 45.230833,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Ruins%20from%20a%20temple%20in%20Naffur.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      33.5,
      15.8
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Ruins_from_a_temple_in_Naffur.jpg"
  },
  {
    "id": "Q5699",
    "nameAr": "أور",
    "nameEn": "Ur",
    "summaryAr": "موقع أثري جنوب العراق",
    "summaryEn": "ancient Mesopotamian city-state",
    "latitude": 30.962222,
    "longitude": 46.104444,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Ur-Nassiriyah.jpg?width=800",
    "isWorldHeritage": false,
    "height": 24,
    "footprint": [
      76.8,
      77.3
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Ur-Nassiriyah.jpg"
  },
  {
    "id": "Q1486703",
    "nameAr": "إيوان المدائن",
    "nameEn": "Taq-i Kisra",
    "summaryAr": "بقايا قصر في العراق",
    "summaryEn": "Sassanid-era Persian monument in modern Iraq",
    "latitude": 33.093722,
    "longitude": 44.580722,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/001125-TaqKasra-Iraq-IMG%207914-2.jpg?width=800",
    "isWorldHeritage": false,
    "height": 37,
    "footprint": [
      73.6,
      34.1
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:001125-TaqKasra-Iraq-IMG_7914-2.jpg"
  },
  {
    "id": "Q12204233",
    "nameAr": "جامع الخلفاء",
    "nameEn": "AlKhulafa Mosque",
    "summaryAr": "مسجد قديم وأثري في العراق بناهُ الخليفة علي المكتفي بالله ،",
    "summaryEn": "mosque in Baghdad, Iraq",
    "latitude": 33.339123,
    "longitude": 44.397691,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/%D9%85%D8%B3%D8%AC%D8%AF%20%D8%A7%D9%84%D8%AE%D9%84%D9%81%D8%A7%D8%A1%20%D9%81%D9%8A%20%D8%A8%D8%BA%D8%AF%D8%A7%D8%AF.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      23.8,
      10.6
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:%D9%85%D8%B3%D8%AC%D8%AF_%D8%A7%D9%84%D8%AE%D9%84%D9%81%D8%A7%D8%A1_%D9%81%D9%8A_%D8%A8%D8%BA%D8%AF%D8%A7%D8%AF.jpg"
  },
  {
    "id": "Q1325641",
    "nameAr": "جامع أم القرى",
    "nameEn": "Umm al-Qura Mosque",
    "summaryAr": "مسجد حديث وكبير في بغداد بني في عهد صدام حسين وشيد في عام 2001",
    "summaryEn": "mosque in Baghdad, Iraq",
    "latitude": 33.337711,
    "longitude": 44.296058,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/%D8%AC%D8%A7%D9%85%D8%B9%20%D8%A3%D9%85%20%D8%A7%D9%84%D9%82%D8%B1%D9%89%20-%20%D8%A8%D9%88%D8%A7%D8%A8%D8%A9%20%D8%AF%D8%AE%D9%88%D9%84%20%D8%A7%D9%84%D9%85%D8%B3%D8%AC%D8%AF.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      13.7,
      12.7
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:%D8%AC%D8%A7%D9%85%D8%B9_%D8%A3%D9%85_%D8%A7%D9%84%D9%82%D8%B1%D9%89_-_%D8%A8%D9%88%D8%A7%D8%A8%D8%A9_%D8%AF%D8%AE%D9%88%D9%84_%D8%A7%D9%84%D9%85%D8%B3%D8%AC%D8%AF.jpg"
  },
  {
    "id": "Q28114309",
    "nameAr": "متحف البصرة الحضاري",
    "nameEn": "Basrah Museum",
    "summaryAr": "متحف في البصرة، العراق",
    "summaryEn": "museum in Basrah",
    "latitude": 30.497384,
    "longitude": 47.86099,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Basrah%20Museum%20in%20Iraq.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      40,
      21.4
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Basrah_Museum_in_Iraq.jpg"
  },
  {
    "id": "Q20410450",
    "nameAr": "جامع المقام",
    "nameEn": "Al-Maqam Mosque",
    "summaryAr": "مسجد يقع في البصرة، العراق",
    "summaryEn": "Mosque in Iraq",
    "latitude": 30.5217,
    "longitude": 47.8373,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/%D8%AC%D8%A7%D9%85%D8%B9%20%D8%A7%D9%84%D9%85%D9%82%D8%A7%D9%85.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      36.5,
      14.6
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:%D8%AC%D8%A7%D9%85%D8%B9_%D8%A7%D9%84%D9%85%D9%82%D8%A7%D9%85.jpg"
  },
  {
    "id": "Q12242708",
    "nameAr": "جامع خطوة الإمام علي",
    "nameEn": "Imam Ali Mosque",
    "summaryAr": "مسجد يقع في البصرة، العراق",
    "summaryEn": "first Islamic mosque outside Mecca and Medina",
    "latitude": 30.39966,
    "longitude": 47.73386,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Imam%20Ali%20Mosque%20in%20Basra.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      10.3,
      9.7
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Imam_Ali_Mosque_in_Basra.jpg"
  },
  {
    "id": "Q22689848",
    "nameAr": "مرقد الإمام الحسن البصري",
    "nameEn": "Mausoleum of Imam al-Hasan of Basra",
    "summaryAr": "مسجد في البصرة",
    "summaryEn": "Historic shrine",
    "latitude": 30.3842,
    "longitude": 47.6999,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Al%20Hasan%20of%20Basra%20Shrine.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      31.1,
      22.6
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Al_Hasan_of_Basra_Shrine.jpg"
  },
  {
    "id": "Q4120608",
    "nameAr": "دير مار إيليا",
    "nameEn": "Dair Mar Elia",
    "summaryAr": "دير في محافظة نينوى، العراق",
    "summaryEn": "abandoned Christian monastery in Iraq",
    "latitude": 36.2924,
    "longitude": 43.131,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Saint%20Elijah's%20Monastery%201.JPG?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      92.1,
      41.8
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Saint_Elijah%27s_Monastery_1.JPG"
  },
  {
    "id": "Q387292",
    "nameAr": "متحف الموصل",
    "nameEn": "Mosul Museum",
    "summaryAr": "متحف عراقي",
    "summaryEn": "archaeological museum in Mosul, Iraq",
    "latitude": 36.337859,
    "longitude": 43.139405,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Views%20around%20the%20Mosul%20Museum%20in%20the%20old%20city%20of%20Mosul%20in%202019%20during%20the%20summer%2C%20following%20war%20with%20the%20Islamic%20State%2001.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      14.1,
      13
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Views_around_the_Mosul_Museum_in_the_old_city_of_Mosul_in_2019_during_the_summer%2C_following_war_with_the_Islamic_State_01.jpg"
  },
  {
    "id": "Q19968534",
    "nameAr": "قلعة الموصل",
    "nameEn": "Bash Tapia Castle",
    "summaryAr": "قلعة في العراق",
    "summaryEn": "castle in Iraq",
    "latitude": 36.3554,
    "longitude": 43.1216,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Bashtabia.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      30.7,
      13.5
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Bashtabia.jpg"
  },
  {
    "id": "Q12204304",
    "nameAr": "جامع النبي يونس",
    "nameEn": "Mosque of the Prophet Yunus",
    "summaryAr": "مسجد يقع في الموصل، العراق",
    "summaryEn": "mosque in Nineveh, Mosul",
    "latitude": 36.347953,
    "longitude": 43.159535,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/NiniveNabiYunisOutside.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      17.1,
      17.4
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:%D8%AC%D8%A7%D9%85%D8%B9_%D8%A7%D9%84%D9%86%D8%A8%D9%8A_%D9%8A%D9%88%D9%86%D8%B3_%D8%B9%D9%84%D9%8A%D9%87_%D8%A7%D9%84%D8%B3%D9%84%D8%A7%D9%85.jpg"
  },
  {
    "id": "Q12204298",
    "nameAr": "جامع النبي جرجيس",
    "nameEn": "Saint George Mosque",
    "summaryAr": "مسجد يقع في الموصل، العراق",
    "summaryEn": "Mosque in Mosul, Iraq",
    "latitude": 36.344531,
    "longitude": 43.130503,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/%D8%AC%D8%A7%D9%85%D8%B9%20%D8%A7%D9%84%D9%86%D8%A8%D9%8A%20%D8%AC%D8%B1%D8%AC%D9%8A%D8%B3%2001.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      40.4,
      22.6
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:%D8%AC%D8%A7%D9%85%D8%B9_%D8%A7%D9%84%D9%86%D8%A8%D9%8A_%D8%AC%D8%B1%D8%AC%D9%8A%D8%B3_01.jpg"
  },
  {
    "id": "Q12204296",
    "nameAr": "جامع الموصل الكبير",
    "nameEn": "Mosul Grand Mosque",
    "summaryAr": "مسجد يقع في الموصل، العراق",
    "summaryEn": "mosque in Iraq",
    "latitude": 36.3575,
    "longitude": 43.141667,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Grand%20mosque%20of%20Mosul%20.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      43.4,
      26
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Grand_mosque_of_Mosul_.jpg"
  },
  {
    "id": "Q24247948",
    "nameAr": "كنيسة اللاتين",
    "nameEn": "Our Lady of the Hour Church",
    "summaryAr": "قائمة ويكيميديا",
    "summaryEn": "church in Mosul, Iraq",
    "latitude": 36.340556,
    "longitude": 43.127222,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Latin%20Church%2C%20Mosul%201980s-1.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      27.2,
      14.6
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Latin_Church%2C_Mosul_1980s-1.jpg"
  },
  {
    "id": "Q19960324",
    "nameAr": "جامع جليل الخياط",
    "nameEn": "Jalil Khayat Mosque",
    "summaryAr": "مسجد حديث في أربيل",
    "summaryEn": "modern mosque in Erbil, Kurdistan, Iraq",
    "latitude": 36.201065,
    "longitude": 44.018547,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Views%20of%20Jalil%20Khayat%20Mosque%20in%20Erbil%2016.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      14.9,
      11.5
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Jalil_Al_Khayat_Mosque%281%29.jpg"
  },
  {
    "id": "Q97645722",
    "nameAr": null,
    "nameEn": "Saint John the Baptist Cathedral, Ankawa",
    "summaryAr": "كنيسة في عنكاوا، العراق",
    "summaryEn": "",
    "latitude": 36.232072,
    "longitude": 43.993503,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Cathedral%20of%20Saint%20John%20the%20Baptist%20for%20the%20Assyrian%20Church%20of%20the%20East%20in%20Ankawa%2008.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      33.2,
      23.8
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Cathedral_of_Saint_John_the_Baptist_for_the_Assyrian_Church_of_the_East_in_Ankawa_08.jpg"
  },
  {
    "id": "Q106864613",
    "nameAr": "متحف الأمن الأحمر",
    "nameEn": "Amna Suraka",
    "summaryAr": "سجن سابق ومتحف حالي في السليمانية، إقليم كردستان العراق",
    "summaryEn": "museum in Sulaimaniyya, Kurdistan Region of Iraq",
    "latitude": 35.562222,
    "longitude": 45.425556,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/'Amna%20Suraka'%20(Red%20Security%20Building)%20in%20Sulaymaniyah%2002.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      17.5,
      21.8
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:%27Amna_Suraka%27_%28Red_Security_Building%29_in_Sulaymaniyah_02.jpg"
  },
  {
    "id": "Q5989794",
    "nameAr": "جامع السليمانية الكبير",
    "nameEn": "Ibrahim Pasha Baban",
    "summaryAr": "هو من مساجد العراق التاريخية، ويعتبر أول مسجد أسس في مدينة السليمانية",
    "summaryEn": "It is one of Iraq's historic archaeological mosques. It was built by Prince Ibrahim Pasha Baban in 1784 . The Mosque of Sulaymaniyah is the first mosque established in the city of Sulaymaniyah",
    "latitude": 35.558,
    "longitude": 45.4405,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Grand%20Mosque%2C%20Sulaymaniyah.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      25.1,
      13
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Grand_Mosque%2C_Sulaymaniyah.jpg"
  },
  {
    "id": "Q31794260",
    "nameAr": "قلعة سروجك",
    "nameEn": "Sarvjak Castle",
    "summaryAr": "",
    "summaryEn": "historical castle in Iraq",
    "latitude": 35.6833,
    "longitude": 45.3,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/%D9%82%DB%95%DA%B5%D8%A7%DB%8C%20%D8%B3%D8%B1%DB%86%DA%86%DA%A9.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      46.3,
      28.2
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:%D9%82%DB%95%DA%B5%D8%A7%DB%8C_%D8%B3%D8%B1%DB%86%DA%86%DA%A9.jpg"
  },
  {
    "id": "Q1144137",
    "nameAr": "قلعة كركوك",
    "nameEn": "Kirkuk Citadel",
    "summaryAr": "قلعة في العراق",
    "summaryEn": "castle in Kirkuk, Iraq",
    "latitude": 35.469722,
    "longitude": 44.395833,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Kirkuk%20citadel.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      26.2,
      11.1
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Kirkuk_citadel.jpg"
  },
  {
    "id": "Q42839071",
    "nameAr": "جامع النبي دانيال",
    "nameEn": "The mosque of the prophet Daniel",
    "summaryAr": "مسجد شيد على قبر يعتقد البعض أنه يضم جسد النبي دانيال، ويقع المسجد ضمن قلعة كركوك",
    "summaryEn": "mosque built on a tomb that some believe that includes the body of the Prophet Daniel, the mosque is located within the citadel of Kirkuk",
    "latitude": 35.468756,
    "longitude": 44.395529,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Kirkukcastle02.JPG?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      16.7,
      12.5
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Kirkukcastle02.JPG"
  },
  {
    "id": "Q12242723",
    "nameAr": "مسجد الحنانة",
    "nameEn": "Al-Hannanah Mosque",
    "summaryAr": "مسجد يقع في النجف، العراق",
    "summaryEn": "shi'ite Mosque in Iraq",
    "latitude": 32.005,
    "longitude": 44.334444,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Hananeh%20masque%20(2015).png?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      16,
      10.5
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Hananeh_masque_%282015%29.png"
  },
  {
    "id": "Q54900458",
    "nameAr": "ضريح كميل بن زياد",
    "nameEn": "Shrine of Kumayl ibn Ziyad",
    "summaryAr": "مرقد كميل",
    "summaryEn": "shrine of a companion of Ali ibn Abi Talib",
    "latitude": 32.006814,
    "longitude": 44.338825,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Hannanah%2C%20Najaf%2C%20Iraq%20-%20panoramio.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      24.5,
      15.8
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Hannanah%2C_Najaf%2C_Iraq_-_panoramio.jpg"
  },
  {
    "id": "Q54887627",
    "nameAr": "مسجد الحر الرياحي",
    "nameEn": "Al-Hurr ibn Yazid Al-Tamimi Mosque",
    "summaryAr": "مسجد في العراق",
    "summaryEn": "",
    "latitude": 32.6513,
    "longitude": 43.985,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Al-Hurr%20ibn%20Yazid(2).jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      27.5,
      26.3
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Al-Hurr_ibn_Yazid%282%29.jpg"
  },
  {
    "id": "Q5684",
    "nameAr": "بابل",
    "nameEn": "Babylon",
    "summaryAr": "إحْدَى مُدُن الْعَالَمِ الْقَدِيم",
    "summaryEn": "capital city of Babylonia and an archaeological site in modern-day Iraq",
    "latitude": 32.5425,
    "longitude": 44.421111,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/DSC%200658-Recovered.jpg?width=800",
    "isWorldHeritage": false,
    "height": 25,
    "footprint": [
      38,
      22.8
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:DSC_0658-Recovered.jpg"
  },
  {
    "id": "Q5940359",
    "nameAr": "قصر العاشق",
    "nameEn": "Qasr al-'Ashiq",
    "summaryAr": "قصر تاريخي عراقي",
    "summaryEn": "palace in Iraq",
    "latitude": 34.241389,
    "longitude": 43.808889,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/%D9%82%D8%B5%D8%B1%20%D8%A7%D9%84%D8%B9%D8%A7%D8%B4%D9%82%20%D9%85%D8%AF%D9%8A%D9%86%D9%87%20%D8%B3%D8%A7%D9%85%D8%B1%D8%A7%D8%A1.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      26.4,
      13
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:%D9%82%D8%B5%D8%B1_%D8%A7%D9%84%D8%B9%D8%A7%D8%B4%D9%82_%D9%85%D8%AF%D9%8A%D9%86%D9%87_%D8%B3%D8%A7%D9%85%D8%B1%D8%A7%D8%A1.jpg"
  },
  {
    "id": "Q12185832",
    "nameAr": "قصر الجوسق",
    "nameEn": "Qasr Al-Jawsaq",
    "summaryAr": "",
    "summaryEn": "Palace in Samarra, Iraq",
    "latitude": 34.231372,
    "longitude": 43.873254,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/%D9%82%D8%B5%D8%B1%20%D8%A7%D9%84%D8%AC%D9%88%D8%B3%D9%82.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      11.8,
      10
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:%D9%82%D8%B5%D8%B1_%D8%A7%D9%84%D8%AC%D9%88%D8%B3%D9%82.jpg"
  },
  {
    "id": "Q108538254",
    "nameAr": "قصر البركة",
    "nameEn": "Jawsaq Palace",
    "summaryAr": "قصر عباسي في العراق",
    "summaryEn": "",
    "latitude": 34.231574,
    "longitude": 43.873325,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/%D9%82%D8%B5%D8%B1%20%D8%A7%D9%84%D8%A8%D8%B1%D9%83%D8%A9%20%D9%81%D9%8A%20%D8%B3%D8%A7%D9%85%D8%B1%D8%A7%D8%A1.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      69.4,
      28.6
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:%D9%82%D8%B5%D8%B1_%D8%A7%D9%84%D8%A8%D8%B1%D9%83%D8%A9_%D9%81%D9%8A_%D8%B3%D8%A7%D9%85%D8%B1%D8%A7%D8%A1.jpg"
  },
  {
    "id": "Q2571655",
    "nameAr": "جسر دلال",
    "nameEn": "Delal Bridge",
    "summaryAr": "جسر في زاخو، اقلیم کوردستان",
    "summaryEn": "bridge over the Khabur",
    "latitude": 37.136111,
    "longitude": 42.695,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Delal%20Bridge.jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      36.2,
      17.5
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Delal_Bridge.jpg"
  },
  {
    "id": "Q98967700",
    "nameAr": "كاتدرائية مار كوركيس",
    "nameEn": "Mar Gorgis Cathedral",
    "summaryAr": "",
    "summaryEn": "",
    "latitude": 37.141,
    "longitude": 42.677667,
    "imageURL": "https://commons.wikimedia.org/wiki/Special:FilePath/Zakho%202011%20(2).jpg?width=800",
    "isWorldHeritage": false,
    "height": 20,
    "footprint": [
      6.8,
      8.2
    ],
    "photo": "https://commons.wikimedia.org/wiki/File:Zakho_2011_%282%29.jpg"
  }
];

export const MUSEUM_FLOORPLAN: MuseumFloor[] = [
  {
    "id": "ground",
    "name": {
      "ar": "الطابق الأرضي",
      "en": "Ground floor"
    },
    "width": 60,
    "height": 40,
    "rooms": [
      {
        "id": "entrance",
        "kind": "entrance",
        "sensory": [
          "crowded"
        ],
        "name": {
          "ar": "المدخل",
          "en": "Entrance"
        },
        "x": 26,
        "y": 34,
        "w": 8,
        "h": 6
      },
      {
        "id": "info",
        "kind": "info",
        "name": {
          "ar": "الاستعلامات",
          "en": "Information"
        },
        "x": 20,
        "y": 34,
        "w": 6,
        "h": 6
      },
      {
        "id": "weapons",
        "kind": "gallery",
        "name": {
          "ar": "قاعة الأسلحة",
          "en": "Arms gallery"
        },
        "x": 0,
        "y": 0,
        "w": 22,
        "h": 18,
        "prefixes": [
          "KFL-SWD",
          "KFL-ARM",
          "KFL-GUN"
        ]
      },
      {
        "id": "textiles",
        "kind": "gallery",
        "name": {
          "ar": "قاعة المنسوجات والرايات",
          "en": "Textiles and banners"
        },
        "x": 22,
        "y": 0,
        "w": 18,
        "h": 18,
        "prefixes": [
          "KFL-TXT",
          "KFL-FIN",
          "KFL-KUF"
        ]
      },
      {
        "id": "metal",
        "kind": "gallery",
        "name": {
          "ar": "قاعة المعادن والشمعدانات",
          "en": "Metalwork and candlesticks"
        },
        "x": 40,
        "y": 0,
        "w": 20,
        "h": 18,
        "prefixes": [
          "KFL-MTL",
          "KFL-CND",
          "KFL-KSH",
          "KFL-CST",
          "KFL-VAS",
          "KFL-LNT"
        ]
      },
      {
        "id": "treasury",
        "kind": "gallery",
        "name": {
          "ar": "قاعة النفائس",
          "en": "Treasury"
        },
        "x": 0,
        "y": 18,
        "w": 20,
        "h": 16,
        "prefixes": [
          "KFL-JWL",
          "KFL-CON",
          "KFL-STP",
          "KFL-MDL",
          "KFL-CLK",
          "KFL-GLS",
          "KFL-LCK",
          "KFL-MSC"
        ]
      },
      {
        "id": "shrine",
        "kind": "gallery",
        "name": {
          "ar": "قاعة أجزاء الضريح",
          "en": "Parts of the shrine"
        },
        "x": 40,
        "y": 18,
        "w": 20,
        "h": 16,
        "prefixes": [
          "KFL-SHR",
          "KFL-DOR",
          "KFL-ZYR",
          "KFL-QHL",
          "KFL-QRB",
          "KFL-SCP",
          "KFL-PNT"
        ]
      },
      {
        "id": "hall",
        "kind": "rest",
        "name": {
          "ar": "البهو",
          "en": "Main hall"
        },
        "x": 20,
        "y": 18,
        "w": 20,
        "h": 16
      },
      {
        "id": "wc",
        "kind": "wc",
        "name": {
          "ar": "دورات المياه",
          "en": "Toilets"
        },
        "x": 0,
        "y": 34,
        "w": 8,
        "h": 6
      },
      {
        "id": "ablution",
        "kind": "ablution",
        "name": {
          "ar": "الوضوء",
          "en": "Ablution"
        },
        "x": 8,
        "y": 34,
        "w": 6,
        "h": 6
      },
      {
        "id": "exit-east",
        "kind": "exit",
        "name": {
          "ar": "مخرج",
          "en": "Exit"
        },
        "x": 54,
        "y": 34,
        "w": 6,
        "h": 6
      }
    ]
  },
  {
    "id": "first",
    "name": {
      "ar": "الطابق الأول",
      "en": "First floor"
    },
    "width": 60,
    "height": 40,
    "rooms": [
      {
        "id": "manuscripts",
        "kind": "gallery",
        "name": {
          "ar": "قاعة المخطوطات والمصاحف",
          "en": "Manuscripts and Qurans"
        },
        "x": 0,
        "y": 0,
        "w": 30,
        "h": 20,
        "prefixes": [
          "KFL-MSS",
          "ALQ-MSS",
          "ALQ-QUR",
          "ALQ-MS",
          "ALQ-MSH"
        ]
      },
      {
        "id": "ane",
        "kind": "gallery",
        "name": {
          "ar": "روائع الشرق الأدنى القديم",
          "en": "Ancient Near East"
        },
        "x": 30,
        "y": 0,
        "w": 30,
        "h": 20,
        "prefixes": [
          "ANE-",
          "ALQ-TAB",
          "ALQ-STL",
          "ALQ-MAP",
          "ALQ-BWL"
        ]
      },
      {
        "id": "islamic",
        "kind": "gallery",
        "name": {
          "ar": "الفنون الإسلامية",
          "en": "Islamic art"
        },
        "x": 0,
        "y": 20,
        "w": 24,
        "h": 14,
        "prefixes": [
          "ALQ-HLM",
          "ALQ-SWD",
          "ALQ-MHR",
          "ALQ-SHR"
        ]
      },
      {
        "id": "prayer",
        "kind": "prayer",
        "sensory": [
          "quiet"
        ],
        "name": {
          "ar": "المصلّى",
          "en": "Prayer room"
        },
        "x": 24,
        "y": 20,
        "w": 14,
        "h": 14
      },
      {
        "id": "cafe",
        "kind": "cafe",
        "name": {
          "ar": "استراحة",
          "en": "Rest area"
        },
        "x": 38,
        "y": 20,
        "w": 12,
        "h": 14
      },
      {
        "id": "shop",
        "kind": "shop",
        "name": {
          "ar": "متجر الهدايا",
          "en": "Gift shop"
        },
        "x": 50,
        "y": 20,
        "w": 10,
        "h": 14
      },
      {
        "id": "stairs",
        "kind": "exit",
        "name": {
          "ar": "الدرج والمصعد",
          "en": "Stairs and lift"
        },
        "x": 0,
        "y": 34,
        "w": 10,
        "h": 6
      }
    ]
  }
];
