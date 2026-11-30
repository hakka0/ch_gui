export const defaultAppearance = {
  hair: '#48557a', eye: '#58a8d8', style: 'long', acc: 'none',
  halo: '#9ad0ff', outfit: ['#f4f7fb', '#587ad8'],
};

export const statsFields = {
  hp: { label: '체력', min: 1, max: 100000, step: 1 },
  atk: { label: '공격력', min: 0, max: 10000, step: 0.1 },
  as: { label: '공격 속도 (회/초)', min: 0.01, max: 20, step: 0.01 },
  def: { label: '피해 감소율 (0~1)', min: 0, max: 1, step: 0.01 },
  range: { label: '사거리 (칸)', min: 1, max: 12, step: 0.1 },
};

export const skillNames = {
  burst: '단일 사격',
  barrage: '연속 사격',
  blast: '범위 폭발',
  snipe: '직선 관통',
  barrier: '배리어',
  heal: '회복',
  buff: '강화',
};

const field = (label, initial, min = 0, max = 100, step = 'any') => ({ label, initial, min, max, step });
const multiplier = field('공격력 배율', 2, 0);
const radius = field('범위 반경 (칸)', 1.5, 0, 12);
const taunt = field('도발 (초)', 0, 0, 60);
const duration = field('지속 시간 (초)', 5, 0.1, 60);
export const skillFields = {
  burst: { mult: multiplier },
  barrage: { mult: multiplier, shots: field('탄환 수', 8, 1, 100, 1) },
  blast: { mult: multiplier, r: radius, selfPct: field('자신의 배리어 · 최대 체력 비율', 0, 0, 1), taunt },
  snipe: { mult: multiplier, w: field('관통 폭 (칸)', 0.6, 0.1, 12) },
  barrier: {
    pct: field('배리어 · 최대 체력 비율', 0.2, 0, 1),
    flat: field('고정 배리어', 0, 0, 10000), r: { ...radius, initial: 0 }, dur: duration, taunt,
  },
  heal: {
    amt: field('고정 회복량', 120, 0, 10000),
    atkMult: field('회복량 공격력 배율', 2, 0),
    pct: field('최대 체력 비례 회복 (0이면 고정/배율 사용)', 0, 0, 1),
    count: field('대상 수 (0이면 전체)', 1, 0, 32, 1),
    shield: field('배리어 · 대상 최대 체력 비율', 0, 0, 1),
  },
  buff: {
    scope: { label: '대상', initial: 'self', options: { self: '자신', near: '주변 아군', team: '모든 아군' } },
    r: radius, atkp: field('공격력 증가율', 0.2, 0, 10),
    as: field('공격 속도 증가율', 0.2, 0, 10), dur: duration,
  },
};

export const manaFields = [
  field('시작 마나', 30, 0, 1000, 1),
  field('최대 마나', 70, 1, 1000, 1),
];
