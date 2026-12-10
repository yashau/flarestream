/**
 * Test data: Keanu Reeves's TV acting credits as TMDB lists them (titles, episode counts and
 * roles from his TMDB page, December 2026; genre ids as TMDB files those shows; vote counts
 * made up to fix an order). Talk shows are "Talk, Comedy"; roles are free text.
 */
const TALK = [10767, 35];

const tv = (
  id: number,
  name: string,
  character: string,
  genre_ids: number[],
  vote_count: number,
  episode_count = 1,
) => ({
  id,
  name,
  character,
  genre_ids,
  vote_count,
  episode_count,
  first_air_date: "2000-01-01",
});

export const KEANU_TV_CREDITS = {
  cast: [
    tv(1, "HBO First Look", "", [99], 30),
    tv(2, "BRZRKR", "B (voice)", [16, 10759], 10),
    tv(3, "Hooligans: The ARCH Racing Project", "Self - Host", [99], 5, 6),
    tv(4, "Dying for Sex", "Jack Traven (archive footage) (uncredited)", [18, 35], 400),
    tv(5, "Visionaries", "Self", [99], 50, 8),
    tv(6, "Severance", "Animated Lumon Administrative Building (voice) (uncredited)", [18], 2500),
    tv(7, "Secret Level", "Pilot (voice)", [16, 10765], 1300),
    tv(8, "Team ZARCO", "HimSelf", [99], 3),
    tv(9, "Action", "Self", [99], 4, 6),
    tv(10, "The Tonight Show Starring Jimmy Fallon", "Self - Musical Guest", TALK, 1200, 2),
    tv(11, "Brawn: The Impossible Formula 1 Story", "Self - Narrator (voice)", [99], 90, 4),
    tv(12, "The Drew Barrymore Show", "Self", TALK, 60),
    tv(13, "The Kelly Clarkson Show", "Self", TALK, 70, 3),
    tv(14, "LIVE with Kelly and Mark", "Self - Guest", TALK, 40),
    tv(15, "The Game Awards", "Self - Presenter", [], 80),
    tv(16, "The Late Show with Stephen Colbert", "Self - Guest", TALK, 900, 7),
    tv(17, "Gemini Home Entertainment", "Jhon wick", [9648, 10765], 35, 16),
    tv(18, "Swedish Dicks", "Tex Johnson", [35, 80], 60, 13),
    tv(19, "The Frame", "Neo", [99], 12),
    tv(20, "The Graham Norton Show", "Self", TALK, 700, 4),
    tv(21, "Jimmy Kimmel Live!", "Self", TALK, 400, 3),
    tv(22, "Today", "Self", [10763, 10767], 100),
    tv(23, "MTV Movie & TV Awards", "Self - Presenter", [], 50),
    tv(24, "Unscripted", "Keanu Reeves", [18, 35], 20),
    tv(25, "E! True Hollywood Story", "", [99], 20),
    tv(26, "MADtv", "Self", [35], 300),
    tv(27, "The Animatrix", "Neo (voice)", [16, 10765], 900),
    tv(28, "The View", "Self", TALK, 90, 2),
    tv(29, "The Tonight Show with Jay Leno", "", TALK, 300, 4),
    tv(30, "Action", "Keanu Reeves", [35], 10),
    tv(31, "Mundo VIP", "Himself", [10764], 2),
    tv(32, "The Oscars", "Self", [], 150, 5),
    tv(33, "Late Show with David Letterman", "Self - Guest", TALK, 500),
    tv(34, "The Word", "", TALK, 5, 3),
    tv(35, "Bill & Ted's Excellent Adventures", "Ted Logan (voice)", [16, 35], 40, 13),
    tv(36, "American Playhouse", "Kip", [18], 25),
    tv(37, "The Comedy Factory", "Crackers", [35], 3),
    tv(38, "Night Heat", "Thug #1", [80, 18], 30, 2),
    tv(39, "Hangin' In", "Teen Client", [35], 2, 10),
  ],
  crew: [],
};
