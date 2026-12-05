'use client';

import { useState } from 'react';
import MarkdownContent from '@/components/content/MarkdownContent';

interface ProductDescriptionEditorProps {
  value: string;
  onChange: (value: string) => void;
  locale: string;
}

export default function ProductDescriptionEditor({ value, onChange, locale }: ProductDescriptionEditorProps) {
  const [preview, setPreview] = useState(false);
  const chinese = locale === 'zh';

  return (
    <div>
      <div className="mb-2 flex gap-2" role="group" aria-label={chinese ? '描述编辑模式' : 'Description editor mode'}>
        <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)} className={`rounded border px-3 py-1 text-sm ${!preview ? 'border-blue-600 text-blue-700' : 'border-gray-300 text-gray-600'}`}>
          {chinese ? '编辑 Markdown' : 'Edit Markdown'}
        </button>
        <button type="button" aria-pressed={preview} onClick={() => setPreview(true)} className={`rounded border px-3 py-1 text-sm ${preview ? 'border-blue-600 text-blue-700' : 'border-gray-300 text-gray-600'}`}>
          {chinese ? '预览' : 'Preview'}
        </button>
      </div>
      {preview ? (
        <div className="min-h-48 rounded-md border border-gray-300 bg-white p-4">
          {value.trim() ? <MarkdownContent content={value} minHeadingLevel={2} /> : <p className="text-sm text-gray-500">{chinese ? '填写描述后可预览' : 'Enter a description to preview it.'}</p>}
        </div>
      ) : (
        <textarea id="description" value={value} onChange={(event) => onChange(event.target.value)} rows={10} aria-describedby="description-format-help" className="w-full rounded-md border border-gray-300 p-3 font-mono text-sm focus:border-blue-500 focus:outline-none" placeholder={'## Product overview\n\nDescribe the product using verified information.\n\n## Technical parameters\n\n| Parameter | Value |\n| --- | --- |'} />
      )}
      <p id="description-format-help" className="mt-2 text-xs leading-5 text-gray-500">
        {chinese ? '支持 ## 标题、列表、加粗和 Markdown 表格。AI 引用已保存的技术参数，品牌、型号、零件号和重量等基础字段保留在原有区域。' : 'Supports ## headings, lists, bold text and Markdown tables. AI uses saved technical parameters. Brand, model, part number and weight stay in their existing fields.'}
      </p>
    </div>
  );
}
