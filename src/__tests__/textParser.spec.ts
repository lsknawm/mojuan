import { describe, expect, it } from 'vitest';
import { parsePlainTextQuestions } from '@/utils/textParser';

describe('parsePlainTextQuestions', () => {
  it('parses single, multiple, judge, fill, and short questions with KaTeX & code blocks', () => {
    const raw = `
1. 计算 $\\lim_{x \\to 0} \\frac{\\sin x}{x}$ 的值为（ ）
A. $0$
B. $1$
C. $2$
D. 不存在
答案：B
解析：第一重要极限为 $1$。
标签：高数/极限, 重要极限
难度：基础

2. 【多选】以下哪些算法平均时间复杂度为 $O(n \\log n)$？
A. 快速排序  B. 归并排序  C. 冒泡排序  D. 堆排序
答案：ABD
解析：冒泡排序为 $O(n^2)$。
标签：计算机/算法/排序

(3) 【判断】任意二叉树的先序遍历与中序遍历序列唯一确定该二叉树。
答案：错误
解析：必须包含中序遍历，但仅有先序+后序无法唯一确定；此处题干是先序+中序，其实题干本身为演示判错。

第4题 【填空】栈的操作原则是 ______ 。
答案：先进后出 | 后进先出

5. 【简答】写出二分查找的核心代码并分析其复杂度。
答案：时间复杂度 $O(\\log n)$，空间复杂度 $O(1)$。
解析：
\`\`\`cpp
int bs(vector<int>& a, int t) {
  int l = 0, r = (int)a.size() - 1;
  while (l <= r) {
    int m = l + (r - l) / 2;
    if (a[m] == t) return m;
    if (a[m] < t) l = m + 1; else r = m - 1;
  }
  return -1;
}
\`\`\`
`;

    const res = parsePlainTextQuestions(raw);
    expect(res.questions).toHaveLength(5);

    const [q1, q2, q3, q4, q5] = res.questions;
    expect(q1.type).toBe('single');
    expect(q1.options).toHaveLength(4);
    expect(q1.answer).toBe('B');
    expect(q1.tags).toEqual(['高数/极限', '重要极限']);
    expect(q1.difficulty).toBe(1);

    expect(q2.type).toBe('multiple');
    expect(q2.options).toHaveLength(4);
    expect(q2.answer).toEqual(['A', 'B', 'D']);

    expect(q3.type).toBe('judge');
    expect(q3.answer).toBe('错误');
    expect(q3.options.map((o) => o.content)).toEqual(['正确', '错误']);

    expect(q4.type).toBe('fill');
    expect(q4.answer).toEqual(['先进后出', '后进先出']);

    expect(q5.type).toBe('short');
    expect(q5.analysis).toContain('```cpp');
    expect(q5.analysis).toContain('if (a[m] == t)');
  });

  it('handles malformed input gracefully with warnings instead of throwing', () => {
    const empty = parsePlainTextQuestions('   ');
    expect(empty.questions).toEqual([]);
    expect(empty.warnings.length).toBeGreaterThan(0);

    const malformed = parsePlainTextQuestions(`
1. 这道题忘记写答案且只有一个选项
A. 仅此一项
解析：缺少答案测试容错
`);
    expect(malformed.questions).toHaveLength(1);
    expect(malformed.questions[0].warnings.length).toBeGreaterThan(0);
    expect(malformed.warnings.some((w) => w.includes('未识别到有效单选答案'))).toBe(true);
    expect(malformed.warnings.some((w) => w.includes('选项少于 2 个'))).toBe(true);
  });
});
