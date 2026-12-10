import { describe, expect, it } from 'vitest';
import {
  classifyAnalysisStatus,
  composeUpdatedAnalysis,
  extractMetadataStub,
  extractSubstantiveAnalysis,
  getAnalysisStatusMeta,
  isAnalysisDoneStatus,
  isAnalysisMissingStatus,
  normalizeAnalysisReview,
  resolveEffectiveAnalysisStatus,
  summarizeAnalysisStatuses,
} from '@/utils/analysis';

describe('analysis classification & quality review utils', () => {
  const sampleStub =
    '**所属科目**：数据结构（2 分）\n\n**考察知识点**：二叉树遍历\n\n**视频精讲**：[前往 B 站观看本题解析视频](https://www.bilibili.com/video/BV1test/?p=1)';

  it('normalizes review aliases cleanly', () => {
    expect(normalizeAnalysisReview('rejected')).toBe('rejected');
    expect(normalizeAnalysisReview('unqualified')).toBe('rejected');
    expect(normalizeAnalysisReview('needs_redo')).toBe('rejected');
    expect(normalizeAnalysisReview('verified')).toBe('verified');
    expect(normalizeAnalysisReview('approved')).toBe('verified');
    expect(normalizeAnalysisReview('unknown')).toBe('auto');
    expect(normalizeAnalysisReview(undefined)).toBe('auto');
  });

  it('distinguishes empty, stub_only, and has_analysis correctly', () => {
    expect(classifyAnalysisStatus('')).toBe('empty');
    expect(classifyAnalysisStatus('暂无解析')).toBe('empty');
    expect(classifyAnalysisStatus(sampleStub)).toBe('stub_only');
    expect(extractSubstantiveAnalysis(sampleStub)).toBe('');
    expect(extractMetadataStub(sampleStub)).toContain('前往 B 站观看本题解析视频');

    const full = `${sampleStub}\n\n### 核心思路\n\n中序遍历左根右。`;
    expect(classifyAnalysisStatus(full)).toBe('has_analysis');
    expect(extractSubstantiveAnalysis(full)).toBe('### 核心思路\n中序遍历左根右。');
  });

  it('computes effective status with manual review overrides', () => {
    const rich = `${sampleStub}\n\n这里是完整文字解析。`;
    expect(resolveEffectiveAnalysisStatus(rich, 'auto')).toBe('has_analysis');
    expect(resolveEffectiveAnalysisStatus(rich, 'verified')).toBe('verified');
    expect(resolveEffectiveAnalysisStatus(rich, 'rejected')).toBe('rejected');
    // Verified on an empty question remains empty rather than falsely verified
    expect(resolveEffectiveAnalysisStatus('', 'verified')).toBe('empty');
    // Rejected on an empty question is still rejected (flagged for redo)
    expect(resolveEffectiveAnalysisStatus('', 'rejected')).toBe('rejected');

    expect(isAnalysisMissingStatus('empty')).toBe(true);
    expect(isAnalysisMissingStatus('stub_only')).toBe(true);
    expect(isAnalysisMissingStatus('rejected')).toBe(true);
    expect(isAnalysisMissingStatus('has_analysis')).toBe(false);
    expect(isAnalysisDoneStatus('has_analysis')).toBe(true);
    expect(isAnalysisDoneStatus('verified')).toBe(true);
  });

  it('preserves 408 metadata stubs and replaces rejected body when replaceRejectedBody=true', () => {
    const oldRejected = `${sampleStub}\n\n### 旧解析（有误）\n\n步骤跳步严重，错误答案 A。`;
    const rewritten = composeUpdatedAnalysis(
      oldRejected,
      '### 新解析\n\n详细推导可得正确答案 **B**。',
      'smart_append',
      { replaceRejectedBody: true },
    );

    expect(rewritten).toContain('前往 B 站观看本题解析视频');
    expect(rewritten).toContain('详细推导可得正确答案 **B**。');
    expect(rewritten).not.toContain('旧解析（有误）');
    expect(rewritten).not.toContain('步骤跳步严重');

    const plainRejected = '旧的纯文本解析，步骤错误。';
    const plainRewritten = composeUpdatedAnalysis(
      plainRejected,
      '全新重写后的纯文本解析。',
      'smart_append',
      { replaceRejectedBody: true },
    );
    expect(plainRewritten).toBe('全新重写后的纯文本解析。');
  });

  it('summarizes analysis stats and status meta labels', () => {
    const stats = summarizeAnalysisStatuses([
      { analysis: '', analysisReview: 'auto' },
      { analysis: sampleStub, analysisReview: 'auto' },
      { analysis: '完整解析 A', analysisReview: 'rejected' },
      { analysis: '完整解析 B', analysisReview: 'auto' },
      { analysis: '完整解析 C', analysisReview: 'verified' },
    ]);

    expect(stats).toEqual({
      total: 5,
      done: 2,
      missing: 3,
      empty: 1,
      stubOnly: 1,
      rejected: 1,
      hasAnalysis: 1,
      verified: 1,
    });

    expect(getAnalysisStatusMeta('rejected').tone).toBe('wrong');
    expect(getAnalysisStatusMeta('verified').tone).toBe('correct');
    expect(getAnalysisStatusMeta('stub_only').tone).toBe('mark');
  });
});
