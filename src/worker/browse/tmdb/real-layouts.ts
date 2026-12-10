/**
 * Real episode layouts for the episode-mapping tests (test-only data). IMDb's are Cinemeta's
 * lists as served in December 2026, compacted: `layout` is "season:episodes" (ranges) per
 * season and `days` the UTC air day of each episode, in (season, episode) order, as days since
 * 1970-01-01 in base 36, three characters each. TMDB's layouts are rebuilt from TMDB's season
 * structure (One Piece: 23 arcs numbered absolutely, 1180 episodes, 39 specials; Game of
 * Thrones: IMDb's seasons, US air dates, 300 specials).
 */
import type { EpisodeRef } from "./episode-map.ts";

const IMDB_ONE_PIECE = {
  layout:
    "0:1-63 1:1-8 2:1-22 3:1-17 4:1-13 5:1-9 6:1-22 7:1-39 8:1-13 9:1-52 10:1-31 11:1-99 " +
    "12:1-56 13:1-100 14:1-35 15:1-62 16:1-49 17:1-118 18:1-33 19:1-98 20:1-14 21:1-194 " +
    "22:1-70 23:1-25",
  days: [
    "81t8i48q78s88s892c92c9cg9dg9kg9mr9mr9wva4va6zah3ar7aynb9abccbm4bt9c0pc3tc4fc3t8g3catcl5cv1bbxcyc",
    "d4dd46d3sdfgdpkdz9c6yenfeqxesheu8eveexjetmf1ff2ef4cf5if7nf8tfarfcifegffffg0fknflnfmtforfpxfr38ec",
    "8f48fb8fp8fw8ga8ga8ga8go8gv8h28h98hg8hn8hu8i18i88if8im8j78j78jl8js8jz8k68kd8kk8kr8l58lc8lq8lx8lx",
    "8m48mb8mi8mp8mw8n38na8nh8nv8nv8o98on8ou8p18pf8pf8pm8pt8q08qs8qz8r68rd8rk8ry8ry8s58sc8sq8sq8tf8tf",
    "8tl8tt8u78ue8ul8us8v68vd8vy8wq8wx8wx8x48xb8xi8xp8ya8ya8yo8yv8z28z98zg8zn8zu90190190890f90t910917",
    "91e91l92192r92692n92k92r92z93j93q93x94594b94i94x95395a95h95o96296996n96u97197897f97m97w98e98e98s",
    "98z99699d99k99r99y9a59ac9aj9ax9b49bb9bi9bp9bw9c39ca9co9cv9d29dn9du9e19e89ef9em9f79fe9fl9fz9g69gd",
    "9gr9gy9h59hc9hq9i49ip9iw9iw9j39ja9jh9jo9kn9l89lf9lm9lt9m09m79me9ml9ms9mz9n69nd9nd9nk9o59oc9oj9ox",
    "9pb9pi9pp9q39qa9qh9r29ru9s19s89sm9sm9st9te9tl9ts9tz9u69ud9uk9ur9vc9vc9vj9vq9vx9w49wb9wi9wp9ww9x3",
    "9xa9xh9xh9y29y99yg9yu9z19zf9zm9zta07a0ea0za16a1da1ka1ya25a2ca3ba3ia3pa3wa43a43a4ha4oa5ua61a68a6t",
    "a70a77a7ea7sa86a8ka95a9ja9qa9xaa4aa4aabaaiaawab3abaabhac9acnacnacuad1ad8adfadmadtae0ae7aeeaelaes",
    "aezaf6afkafrafyag5agcagjagxah4ahbahiahpahwai3aiaaihaioaivaj2aj9ajgajnajuak1ak8akfakmaktal0alsalz",
    "am6amdamkamrancanjanqanxao4aobaoiaopaowap3apaapoapvaq2aq9aqgaqnaquar1ar8arfarmartas0aslassaszat6",
    "atdatkatratyau5aucaujauqauxav4aviavpavwaw3awaawhawoawvax2ax9axgaxnay8ayfaymaytaz0az7azeazlazzb06",
    "b0db0kb0rb0yb15b1cb1jb1qb24b2bb2ib2pb2wb33b3ab3hb3ob3vb42b49b4gb4nb4ub51b58b5mb5tb60b67b6eb6mb6s",
    "b6zb76b7db7kb7rb7yb85b8cb8jb8qb8xb94b9bb9ib9pba3baabahbaobavbb2bb9bbgbbnbbubc1bc8bcfbcmbctbd0bd7",
    "bdebdlbdsbdzbe6bedbekberbf5bfcbfqbfxbg4bgbbgibgpbgwbh3bhabhhbhobhvbi2bi9bigbinbiubj1bj8bjfbjmbjt",
    "bk7bkebklbksbkzbl6bldblrblybm5bmjbmqbmxbn4bnbbnibnpbnwbo3boabohboobovbp2bp9bpgbpubq1bq8bqfbqmbqt",
    "br0br7brebrlbrsbrzbs6bsdbskbsrbsybt5btcbtjbtqbtxbubbuibupbuwbv3bvabvhbvobvvbw9bwgbwnbwubx1bx8bxf",
    "bxmbxtby0by7byebylbysbyzbz6bzdbzkbzyc05c0cc0jc0qc0xc14c1bc1ic1pc1wc23c2ac2hc2oc2vc32c39c3gc3nc3u",
    "c41c4fc4mc4tc50c57c5ec5lc5zc6dc6kc6rc75c7cc7jc7qc7xc84c8bc8ic8pc8wc93c9ac9hc9oc9vca2cagcancaucb1",
    "cb8cbfcbmcbtcc0cc7ccecclccscczcd6cddcdkcdrcdyce5cejceqcexcf4cfbcficfpcfwcg3cghcgocgvch2ch9chgchn",
    "chuci1ci8cifcimcitcj0cj7cjecjlcjscjzckdckkckrckycl5clccljclqclxcm4cmbcmicmpcmwcn3cnacnhcnocnvco2",
    "co9cogcoucp1cp8cpfcpmcptcq7cqlcqscqzcr6crdcrkcrrcrycs5csccsjcsqcsxct4ctbctictpctwcu3cuhcuocuvcv2",
    "cv9cvgcvncvucw1cw8cwfcwmcwtcx0cx7cxecxlcxscxzcy6cydcykcyycz5czcczjczxd04d0bd0id0wd13d1ad1hd1od1v",
    "d22d29d2gd2nd2ud31d38d3fd3md3td40d47d4ld4sd56d5dd5kd5rd65d6cd6jd6qd6xd74d7bd7id7pd7wd83d8ad8hd8o",
    "d92d99d9gd9nd9uda1da8dafdamdb0db7dbedbldbsdbzdc6dcddckdcrdcydd5ddcddjddqddxde4debdeidepdewdf3dfa",
    "dfhdfodg2dg9dggdggdgudh1dh8dhfdhmdhtdi0di7diedildisdj6djddjkdjrdjydk5dkcdkqdl4dlbdlidlpdlwdm3dma",
    "dmhdmodmvdn2dn9dngdnndnudo1do8dofdomdotdp0dp7dpedpldpsdq6dqddqkdqrdqydr5drcdrjdrqdrxds4dsidspdsw",
    "dtadthdtodtvdu2du9dugdunduudv8dvfdvmdvtdw0dw7dwedwldwsdwzdx6dxddxkdxrdxydy5dycdyjdyqdyxdz4dzbdzi",
    "dzpdzwe03e0ae0he0oe0ve12e19e1ge1ue21e28e2fe2me2te30e3ee3le3se3ze46e4de4ke4re5ce5je5qe5xe64e6be89",
    "e8ge8ne8ue91e98e9fe9me9tea0ea7eaeealeaseazeb6ebdebkebrebyec5eccecjecqecxed4edbedpedwee3eeaeeheeo",
    "eevef2ef9efnefueg1eg8egfegmegteh0eh7eheehlehsehzei6eideikeireiyej5ejcejjejqejxek4ekbekiekpekwel3",
    "elaeloelvem2em9emgemnemuen1en8enteo0eo7eoeeoleoseozep6epdeqjeqqer4erberierperwes3esaesoesvet2et9",
    "etgetnetueu1eufeumeutev0ev7evlevsevzew6ewdewkewrewyex5excexxey4eybeyieypeywez3ezaezvf02f09f0gf0n",
    "f0uf11f18f1mf1tf20f27f2lf2sf2zf36f3kf3rf3yf45f4jf4qf4xf54f5bf5pf5wf63f6af6hf6of6vf72f79f7gf81f88",
    "f8ff8mf90f97f9ef9lf9zfa6fadfakfayfb5fbcfbjfbqfbxfc4fcbfcpfcwfd3fdafdofdvfe2fe9fenfeuff1ff8ffmfft",
    "fknfkofkvfl2fl9flgflufm1fm8fmffmmfn0fn7fnefnsfnzfo6fodfokfoyfp5fpcfpjfq4fqbfqifqpfqwfrafrhfrofrv",
    "fs2fusfuzfv6fvdfvkfvrfvyfw5fwcfwjfwqfwxfx4fxifxpfxwfy3fyafyhfyofyvfz2fz9fzgfzn",
  ].join(""),
};

const IMDB_GOT = {
  layout: "0:1-24,26-40,42-57 1:1-10 2:1-10 3:1-10 4:1-10 5:1-10 6:1-10 7:1-7 8:1-6",
  days: [
    "bj9bmkbmobmrbplbwgc65c85cfjcgecpncqncqqcsid1sd4nd4nd4nd4nd4nd3gd4dd3ude9desdesdesdexdf4dfbdfjdfj",
    "dftdfxdg0dg4dgbdgidgpdw1dw0dvvdw2dw1dw9dw8dwgdwfdwmdwmdwudwudx7egeegebmybn5bncbnjbnqbnxbo4bobboi",
    "bopbwobwvbx2bx9bxgbxnbxuby1by8byfc6sc6zc76c7dc7kc7rc7yc85c8jc8qch3chachhchochvci2ci9cinciucj1cre",
    "crlcrscrzcs6csdcskcsrcsyct5d1wd23d2ad2hd2od2vd32d39d3gd3ndecdejdeqdexdf4dfbdfidw1dw8dwfdwmdwtdx0",
  ].join(""),
};

function decode(src: { layout: string; days: string }): EpisodeRef[] {
  const out: EpisodeRef[] = [];
  for (const part of src.layout.split(" ")) {
    const [season, ranges] = part.split(":");
    for (const range of (ranges ?? "").split(",")) {
      const [from, to] = range.split("-").map(Number);
      for (let e = from ?? 0; e <= (to ?? from ?? 0); e++) {
        const code = src.days.slice(out.length * 3, out.length * 3 + 3);
        out.push({ season: Number(season), episode: e, day: parseInt(code, 36) });
      }
    }
  }
  return out;
}

export const imdbOnePiece = (): EpisodeRef[] => decode(IMDB_ONE_PIECE);
export const imdbGameOfThrones = (): EpisodeRef[] => decode(IMDB_GOT);

/** TMDB's One Piece arcs (seasons 1–23), episodes per season, numbered 1…1180 throughout. */
export const TMDB_ONE_PIECE_SEASONS = [
  61, 16, 15, 38, 13, 52, 33, 35, 73, 45, 26, 14, 35, 60, 62, 50, 118, 33, 98, 14, 197, 67, 25,
];

/**
 * TMDB's One Piece: the same broadcasts as IMDb's (episode k airs when IMDb's k-th does), plus
 * episode 1180, a week after IMDb's last (not on IMDb yet); a few dates a day off or missing,
 * as on TMDB; 39 specials (IMDb's first 39, numbered 1–39).
 */
export function tmdbOnePiece(): EpisodeRef[] {
  const imdb = imdbOnePiece();
  const regular = imdb.filter((e) => e.season > 0);
  const specials = imdb.filter((e) => e.season === 0).slice(0, 39);
  const out: EpisodeRef[] = specials.map((e, i) => ({ season: 0, episode: i + 1, day: e.day }));
  let abs = 0;
  TMDB_ONE_PIECE_SEASONS.forEach((count, i) => {
    for (let n = 0; n < count; n++) {
      abs++;
      const day = regular[abs - 1]?.day ?? (regular.at(-1)?.day ?? 0) + 7;
      const shifted = abs % 97 === 0 ? day + 1 : day;
      out.push({ season: i + 1, episode: abs, day: abs % 251 === 0 ? null : shifted });
    }
  });
  return out;
}

/**
 * TMDB's Game of Thrones: IMDb's seasons on US dates (a day before IMDb's UTC ones), and 300
 * specials: IMDb's 55 among 245 extras (featurettes IMDb does not list, some undated).
 */
export function tmdbGameOfThrones(): EpisodeRef[] {
  const imdb = imdbGameOfThrones();
  const regular = imdb
    .filter((e) => e.season > 0)
    .map((e) => ({ ...e, day: e.day === null ? null : e.day - 1 }));
  const known = imdb.filter((e) => e.season === 0);
  const specials: EpisodeRef[] = [];
  for (let n = 1; n <= 300; n++) {
    const k = (n - 1) % 5 === 0 ? known[(n - 1) / 5] : undefined;
    // extras: undated, or dated where IMDb lists nothing (2038 on)
    const day = k ? (k.day === null ? null : k.day - 1) : n % 2 === 0 ? null : 24_900 + n;
    specials.push({ season: 0, episode: n, day });
  }
  return [...specials, ...regular];
}
