/** Lucide static copy, volume-2 and languages icons (ISC).
 * Source: https://github.com/lucide-icons/lucide/tree/main/icons (2026-10-18)
 * Full notice: docs/licenses/lucide/LICENSE. No runtime dependency.
 */
import type {ReactNode} from 'react';
import type {IconProps} from '../todo/next/icons';
function Glyph({size=16,className,children}:IconProps&{children:ReactNode}){
 return <svg width={size} height={size} className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{children}</svg>;
}
export function SelectionCopyIcon(props:IconProps){return <Glyph {...props}><rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
  <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></Glyph>;}
export function SelectionReadIcon(props:IconProps){return <Glyph {...props}><path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" />
  <path d="M16 9a5 5 0 0 1 0 6" />
  <path d="M19.364 18.364a9 9 0 0 0 0-12.728" /></Glyph>;}
export function SelectionTranslateIcon(props:IconProps){return <Glyph {...props}><path d="m5 8 6 6" />
  <path d="m4 14 6-6 2-3" />
  <path d="M2 5h12" />
  <path d="M7 2h1" />
  <path d="m22 22-5-10-5 10" />
  <path d="M14 18h6" /></Glyph>;}
