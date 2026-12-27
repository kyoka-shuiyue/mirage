import * as React from 'react'

/** 月牙下沿的倒影由近及远收窄。静态 SVG 无帧循环，颜色与引用按会话隔离。 */
export function MoonRipple(): React.ReactElement {
  const id = React.useId()
  return (
    <svg className="welcome-moon" aria-hidden="true" focusable="false" viewBox="0 0 152 110" fill="none">
      <defs>
        <linearGradient id={id + '-silver'} className="moon-metal" x1="47" y1="9" x2="81" y2="84" gradientUnits="userSpaceOnUse">
          <stop stopColor="#283c60" />
          <stop offset=".28" stopColor="#617797" />
          <stop offset=".54" stopColor="#b3c2d8" />
          <stop offset=".72" stopColor="#edf1f9" />
          <stop offset=".89" stopColor="#93a5bf" />
          <stop offset="1" stopColor="#526789" />
        </linearGradient>
        <linearGradient id={id + '-tide'} className="moon-water" gradientUnits="userSpaceOnUse" x1="4" x2="148" y2="0">
          <stop stopColor="#8ea4c6" stopOpacity="0" />
          <stop offset=".47" stopColor="#526b90" />
          <stop offset="1" stopColor="#879cbf" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={id + '-shade'} cx=".78" cy=".19" r=".83">
          <stop stopColor="white" stopOpacity="0" />
          <stop offset=".75" stopColor="#f3f6fb" stopOpacity=".55" />
          <stop offset="1" stopColor="#c8d4e6" stopOpacity=".87" />
        </radialGradient>
      </defs>
      <g className="moon-phase">
        <circle cx="76" cy="43" r="38" fill={`url(#${id}-shade)`} />
        <path d="M88 6.94A38 38 0 1 0 113.8 46.9A31.2 31.2 0 1 1 88 6.94Z" fill={`url(#${id}-silver)`} />
        <path d="M88 6.94A31.2 31.2 0 1 0 113.8 46.9" stroke="white" strokeWidth=".95" />
        <path d="M40.6 53.7C47 75 75.6 87.7 98 69.4" stroke="white" strokeOpacity=".72" strokeWidth=".8" />
        <path className="moon-star" d="M96 15C96.7 22.8 97.2 23.3 105 24C97.2 24.7 96.7 25.2 96 33C95.3 25.2 94.8 24.7 87 24C94.8 23.3 95.3 22.8 96 15Z" fill="#607698" />
      </g>
      <g className="moon-reflection" stroke={`url(#${id}-tide)`} strokeLinecap="round" strokeWidth="1.15">
        <path d="M3 85.5h71m3 0h72" opacity=".52" />
        <path d="M39 89h7m5 0h42m6 0h20M28 93h36m5 0h37" opacity=".55" />
        <path d="M54 97h29m4 0h18M60 101h23M67 105h13" opacity=".27" />
      </g>
    </svg>
  )
}
