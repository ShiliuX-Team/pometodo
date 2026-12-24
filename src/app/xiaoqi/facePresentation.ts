/** 两眼共用的位移：先把眼神重心归一到右侧，再由外层统一朝向屏内。
 * 不改变眼距、眼形或两眼相对动作；连续位移避免换眼形时突然翻面。
 */
export function inwardGazeOffset(center: number): number {
  return Math.max(18, Math.abs(center)) - center;
}
