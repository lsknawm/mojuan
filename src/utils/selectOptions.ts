import type { QuestionBank } from '@/types/models';

export interface SelectOption<T extends string | number = string> {
  value: T;
  label: string;
  description?: string;
  badge?: string | number;
  group?: string;
  disabled?: boolean;
}

export interface BuildBankSelectOptionsConfig {
  includeAll?: boolean;
  allLabel?: string;
  allCount?: number;
  countByBankId?: Map<string, number>;
  labelPrefix?: string;
}

function resolveBankGroup(bank: QuestionBank): string {
  if (bank.visibility === 'private') {
    return '个人题库';
  }
  if (bank.category === '高等数学' || bank.id.startsWith('bank_math_')) {
    return '公共 · 高等数学';
  }
  if (bank.category === '408 历年真题' || bank.id.startsWith('bank_408_')) {
    return '公共 · 408 历年真题';
  }
  return bank.category || '公共题库';
}

export function buildBankSelectOptions(
  banks: QuestionBank[],
  opts?: BuildBankSelectOptionsConfig,
): SelectOption<string>[] {
  const result: SelectOption<string>[] = [];

  if (opts?.includeAll) {
    result.push({
      value: 'all',
      label: opts.allLabel ?? '全部题库',
      badge: opts.allCount,
    });
  }

  const privateGroup: SelectOption<string>[] = [];
  const mathGroup: SelectOption<string>[] = [];
  const cs408Group: SelectOption<string>[] = [];
  const otherGroups = new Map<string, SelectOption<string>[]>();

  for (const bank of banks) {
    const group = resolveBankGroup(bank);
    const option: SelectOption<string> = {
      value: bank.id,
      label: opts?.labelPrefix ? `${opts.labelPrefix}${bank.name}` : bank.name,
      badge: opts?.countByBankId ? (opts.countByBankId.get(bank.id) ?? 0) : undefined,
      group,
    };

    if (group === '个人题库') {
      privateGroup.push(option);
    } else if (group === '公共 · 高等数学') {
      mathGroup.push(option);
    } else if (group === '公共 · 408 历年真题') {
      cs408Group.push(option);
    } else {
      const bucket = otherGroups.get(group);
      if (bucket) bucket.push(option);
      else otherGroups.set(group, [option]);
    }
  }

  result.push(...privateGroup, ...mathGroup, ...cs408Group);
  for (const bucket of otherGroups.values()) {
    result.push(...bucket);
  }

  return result;
}
