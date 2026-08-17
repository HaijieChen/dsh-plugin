export function didTurnIdle(previousRunning: boolean, nextRunning: boolean): boolean {
  return previousRunning && !nextRunning
}
