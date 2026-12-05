export const countLabel = (
  count: number, [one, few, many]: readonly [string, string, string],
): string => {
  const lastTwo = count % 100;
  if (lastTwo >= 11 && lastTwo <= 14) return `${count} ${many}`;
  const last = count % 10;
  if (last === 1) return `${count} ${one}`;
  if (last >= 2 && last <= 4) return `${count} ${few}`;
  return `${count} ${many}`;
};
