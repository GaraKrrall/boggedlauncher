export function renderSnowyPineSvg(variant = 0) {
  if (variant === 1) {
    return `
      <svg class="mr-winter-pine sm" viewBox="0 0 28 38" xmlns="http://www.w3.org/2000/svg">
        <rect x="12" y="30" width="4" height="8" rx="1" fill="#5b3b22"/>
        <polygon points="14,12 25,31 3,31" fill="#1e5a3e"/>
        <polygon points="14,6 22,22 6,22" fill="#256b49"/>
        <polygon points="14,1 20,13 8,13" fill="#2e7d55"/>
        <path d="M14,1 L19.6,12.2 Q16.5,10.2 14,12 Q11.5,10 8.4,12.2 Z" fill="#f2f7fd"/>
        <path d="M10.2,17.2 L6.5,21.5 Q10.2,19.4 14,21.2 Q17.8,19.4 21.5,21.5 L17.8,17.2 Q14,18.6 10.2,17.2 Z" fill="#e9f2fc"/>
        <path d="M7.5,26.8 L3.6,30.6 Q8.5,28.5 14,30.4 Q19.5,28.5 24.4,30.6 L20.5,26.8 Q14,28.2 7.5,26.8 Z" fill="#e2edf9"/>
      </svg>`;
  }
  return `
    <svg class="mr-winter-pine lg" viewBox="0 0 36 50" xmlns="http://www.w3.org/2000/svg">
      <rect x="15.5" y="40" width="5" height="10" rx="1.2" fill="#54361f"/>
      <polygon points="18,19 33,42 3,42" fill="#194e35"/>
      <polygon points="18,11 29,31 7,31" fill="#216143"/>
      <polygon points="18,3 25.5,20 10.5,20" fill="#297550"/>
      <path d="M18,3 L24.6,17.6 Q21,15 18,17.2 Q15,15 11.4,17.6 Z" fill="#f6faff"/>
      <path d="M12.2,24.8 L7.4,30.5 Q12.8,27.8 18,30.2 Q23.2,27.8 28.6,30.5 L23.8,24.8 Q18,26.8 12.2,24.8 Z" fill="#ecf4fc"/>
      <path d="M8.6,35.6 L3.6,41.6 Q10.8,38.8 18,41.2 Q25.2,38.8 32.4,41.6 L27.4,35.6 Q18,37.8 8.6,35.6 Z" fill="#e3eef9"/>
    </svg>`;
}

export function renderWinterSnowmanSvg(scarf, scarfDark) {
  return `
    <svg class="mr-winter-snowman" viewBox="0 0 46 56" xmlns="http://www.w3.org/2000/svg">
      <ellipse cx="23" cy="52" rx="12.5" ry="2.6" fill="rgba(105,135,170,0.28)"/>
      <circle cx="23" cy="42" r="10.8" fill="#f5f9fd" stroke="#c8d8e8" stroke-width="0.9"/>
      <circle cx="23" cy="26.5" r="8" fill="#f8fbff" stroke="#c8d8e8" stroke-width="0.9"/>
      <g class="mr-sm-arm-l">
        <line x1="15.5" y1="25.5" x2="6" y2="18.5" stroke="#624024" stroke-width="2" stroke-linecap="round"/>
        <line x1="9.5" y1="21" x2="7.5" y2="16.5" stroke="#624024" stroke-width="1.5" stroke-linecap="round"/>
      </g>
      <g class="mr-sm-arm-r">
        <line x1="30.5" y1="25.5" x2="40" y2="18" stroke="#624024" stroke-width="2" stroke-linecap="round"/>
        <line x1="36.5" y1="20.5" x2="39" y2="16" stroke="#624024" stroke-width="1.5" stroke-linecap="round"/>
      </g>
      <circle cx="23" cy="23.5" r="1.25" fill="#1d222b"/>
      <circle cx="23" cy="28" r="1.25" fill="#1d222b"/>
      <circle cx="23" cy="14" r="6.3" fill="#ffffff" stroke="#c8d8e8" stroke-width="0.9"/>
      <circle cx="20.8" cy="12.5" r="1.1" fill="#181c24"/>
      <circle cx="25.2" cy="12.5" r="1.1" fill="#181c24"/>
      <circle cx="21.1" cy="12.1" r="0.38" fill="#ffffff"/>
      <circle cx="25.5" cy="12.1" r="0.38" fill="#ffffff"/>
      <path d="M20.3 15.6 Q23 18.4 25.7 15.6" fill="none" stroke="#181c24" stroke-width="1.35" stroke-linecap="round"/>
      <polygon points="23,13.6 30,14.8 23,15.8" fill="#f97316"/>
      <rect x="16.6" y="19" width="12.8" height="3.5" rx="1.75" fill="${scarf}"/>
      <path class="mr-sm-scarf" d="M25.5 21 Q28.2 25.5 27.2 29.5 L30.6 29.5 Q31.2 25.5 28.8 21 Z" fill="${scarfDark}"/>
      <path d="M17.2 9.4 A5.8 5.8 0 0 1 28.8 9.4 Z" fill="${scarf}"/>
      <rect x="16.1" y="8.4" width="13.8" height="2.8" rx="1.4" fill="#f4f8fc"/>
      <circle cx="23" cy="3.1" r="2.2" fill="#ffffff"/>
    </svg>`;
}

export function renderWinterCardDecor(idx) {
  const scarf = idx === 0 ? "#1bd96a" : "#3b82f6";
  const scarfDark = idx === 0 ? "#139c4c" : "#2563eb";
  const flakes = [
    [5, 0, 2.2, 3], [14, 0.8, 1.8, 2.5], [24, 1.6, 2.5, 3.5], [36, 0.4, 1.9, 2.5],
    [48, 1.2, 2.4, 3], [60, 0.2, 1.7, 2.5], [73, 1.0, 2.3, 3.5], [84, 1.8, 2.0, 2.5], [93, 0.6, 2.2, 3]
  ].map(([left, delay, dur, sz]) =>
    `<span class="mr-wflake" style="left:${left}%;width:${sz}px;height:${sz}px;animation-delay:${delay}s;animation-duration:${dur + 1.4}s"></span>`
  ).join("");

  const topScene = idx === 0
    ? `
      <div class="mr-winter-trees-left">
        ${renderSnowyPineSvg(1)}
        ${renderSnowyPineSvg(0)}
      </div>
      <div class="mr-winter-trees-right">
        ${renderSnowyPineSvg(1)}
        ${renderWinterSnowmanSvg(scarf, scarfDark)}
      </div>`
    : `
      <div class="mr-winter-trees-left is-alt">
        ${renderWinterSnowmanSvg(scarf, scarfDark)}
        ${renderSnowyPineSvg(1)}
      </div>
      <div class="mr-winter-trees-right is-alt">
        ${renderSnowyPineSvg(0)}
        ${renderSnowyPineSvg(1)}
      </div>`;

  return `
    <div class="mr-winter-top-cap" aria-hidden="true">
      <svg class="mr-winter-cap-svg" viewBox="0 0 1000 30" preserveAspectRatio="none">
        <defs>
          <linearGradient id="mrTopSnow${idx}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#ffffff"/>
            <stop offset="55%" stop-color="#ebf4fc"/>
            <stop offset="100%" stop-color="#c6d7e8"/>
          </linearGradient>
        </defs>
        <path d="M0,18 L0,11 Q45,2 105,8 Q170,13 240,6 Q320,1 405,9 Q495,15 585,6 Q675,1 765,8 Q855,14 935,6 Q978,3 1000,10 L1000,18 Q945,22 895,18 Q835,14 785,20 Q715,28 640,18 Q570,13 505,19 Q435,27 365,17 Q295,13 230,19 Q165,26 105,17 Q45,14 0,18 Z" fill="url(#mrTopSnow${idx})"/>
      </svg>
    </div>
    <svg class="mr-winter-corner mr-wc-bl" viewBox="0 0 64 24" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="mrCornerL${idx}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#f6faff"/>
          <stop offset="100%" stop-color="#ceddec"/>
        </linearGradient>
      </defs>
      <path d="M0,24 L0,6 Q14,10 26,17 Q42,21 64,24 Z" fill="url(#mrCornerL${idx})"/>
    </svg>
    <svg class="mr-winter-corner mr-wc-br" viewBox="0 0 64 24" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="mrCornerR${idx}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#f6faff"/>
          <stop offset="100%" stop-color="#ceddec"/>
        </linearGradient>
      </defs>
      <path d="M64,24 L64,5 Q48,10 36,16 Q20,21 0,24 Z" fill="url(#mrCornerR${idx})"/>
    </svg>
    <div class="mr-winter-flakes" aria-hidden="true">${flakes}</div>
    ${topScene}
  `;
}
