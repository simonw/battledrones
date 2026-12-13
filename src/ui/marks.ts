/** Display lettering and cockpit pictograms, all at the current text colour. */
const paths = {
  duel: "M4 4h4l12 13-3 3L4 7zM14 18l5-5M17 4h3v3l-4 4-3-3zM4 17l4-4 3 3-4 4zM5 13l5 5",
  shield: "M12 2 3 6v5q0 6 9 11 9-5 9-11V6zM8 13l4-4 4 4",
  ops: "M5 3h14v14l-7 4-7-4zM9 8h6M9 12h6",
  audio: "M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8M19 5q7 7 0 14",
  muted: "M3 9h4l5-5v16l-5-5H3zM16 9l6 6m0-6-6 6",
  play: "M6 3 20 12 6 21z",
  arrow: "M3 12h17m-7-7 7 7-7 7",
  online: "M12 2a10 10 0 1 0 .01 0M2 12h20M12 2q-9 10 0 20 9-10 0-20",
  sound: "M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4",
  watch: "M2 12Q12-3 22 12 12 27 2 12M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  replay: "M3 10a9 9 0 1 1 2 8M3 4v6h6M12 8v5l3 2",
  help: "M12 2a10 10 0 1 0 .01 0M9 9c0-4 6-4 6 0 0 2-3 2-3 5m0 3v.2",
  tune: "M3 6h3m4 0h11M3 12h11m4 0h3M3 18h5m4 0h9M6 4v4h4V4zM14 10v4h4v-4zM8 16v4h4v-4z",
  medal: "M5 3l5 8h4l5-8h-5l-2 4-2-4zM7 16a5 5 0 1 0 10 0 5 5 0 1 0-10 0",
  calendar: "M3 5h18v16H3zM3 10h18M8 3v4m8-4v4m-8 8h3",
  pause: "M6 4h3v16H6zM15 4h3v16h-3z",
  dash: "M3 5l6 7-6 7h5l6-7-6-7zM13 5l6 7-6 7",
  nova: "M12 1l2.4 7 6-4-4 6 7 2-7 2 4 6-6-4-2 7-2-7-6 4 4-6-7-2 7-2-4-6 6 4z",
  mech: "M3 8l4-5h10l4 5v8l-5 5H8l-5-5zM3 10l5 3h8l5-3M9 17h6M8 9h8",
  arc: "M13 2 4 14h7l-1 8 10-13h-8z",
  magnet: "M4 5h5v9a3 3 0 0 0 6 0V5h5v9a8 8 0 0 1-16 0zM4 9h5m6 0h5",
  heal: "M9 4h6v5h5v6h-5v5H9v-5H4V9h5z",
  target: "M12 4a8 8 0 1 0 .01 0M12 1v6m0 10v6M1 12h6m10 0h6M12 12h.01"
};

export type Mark = keyof typeof paths;
export function mark(id: Mark): string {
  return `<svg class="mark" viewBox="0 0 24 24" aria-hidden="true" fill="${id === "play" ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[id]}"/></svg>`;
}

export const wordmark = `<svg class="wordmark" viewBox="0 0 352 132" role="img" aria-label="Battle Drones">
  <g transform="translate(22 1) skewX(-9)" fill-rule="evenodd">
    <g fill="#fff">
      <path d="M0 0H45L51 6V25L46 30L52 35V53L45 60H0ZM17 13V24H34V13ZM17 36V47H35V36Z"/>
      <path d="M55 60 72 0H99L116 60H97L95 50H76L74 60ZM79 36H92L86 11Z"/>
      <path d="M111 0H163V15H146V60H128V15H111ZM168 0H220V15H203V60H185V15H168Z"/>
      <path d="M225 0H243V45H272V60H225ZM277 0H327V14H295V23H323V36H295V46H327V60H277Z"/>
    </g>
    <g fill="#ffbf35" transform="translate(0 68)">
      <path d="M0 0H43L52 9V51L43 60H0ZM17 14V46H34V14Z"/>
      <path d="M57 0H102L109 7V33L101 40L112 60H92L83 41H74V60H57ZM74 14V28H91V14Z"/>
      <path d="M123 0H160L168 8V52L160 60H123L115 52V8ZM133 14V46H150V14Z"/>
      <path d="M174 0H192L210 31V0H227V60H209L191 30V60H174ZM233 0H276V14H250V23H273V36H250V46H276V60H233Z"/>
      <path d="M288 0H327V14H298V23H321L328 30V53L321 60H281V46H311V37H288L281 30V7Z"/>
    </g>
  </g>
</svg>`;
