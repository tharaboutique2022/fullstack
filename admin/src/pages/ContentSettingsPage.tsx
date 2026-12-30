import { useEffect, useState } from 'react';
import type { ContentPageView } from '@ecomm/shared/api.types';
import { QueryState } from '@/components/QueryState';
import { getErrorMessage } from '@/lib/apiClient';
import { useAdminPages, useAdminSettings, useSavePage, useSaveSettings } from '@/hooks/useSettings';

interface Field {
  key: string;
  label: string;
  hint?: string;
  type?: 'text' | 'number' | 'checkbox' | 'textarea';
}

const SECTIONS: Array<{ title: string; note?: string; fields: Field[] }> = [
  {
    title: 'Support contact',
    note: 'Shown on the Help screen in the app.',
    fields: [
      { key: 'supportEmail', label: 'Support email' },
      { key: 'supportPhone', label: 'Support phone', hint: 'With country code, e.g. +919876543210' },
      { key: 'supportWhatsapp', label: 'WhatsApp number', hint: 'Digits only with country code, e.g. 919876543210' },
      { key: 'supportHours', label: 'Support hours' },
    ],
  },
  {
    title: 'Order fees',
    note: 'Applied to new orders only. Totals are always calculated on the server.',
    fields: [
      { key: 'flatShippingFee', label: 'Flat shipping fee (₹)', type: 'number' },
      { key: 'platformFee', label: 'Platform fee (₹)', type: 'number' },
      { key: 'freeShippingAbove', label: 'Free shipping above (₹)', type: 'number', hint: 'Leave empty for no free shipping' },
    ],
  },
  {
    title: 'Delivery area',
    note: 'Addresses and orders outside this area are rejected. Entries are comma separated: a whole pincode or its first digits.',
    fields: [
      { key: 'deliveryPincodePrefixes', label: 'Deliver to', hint: '60 to 64 is Tamil Nadu. Empty means no limit.', type: 'textarea' },
      { key: 'deliveryBlockedPincodes', label: 'Except', hint: 'Puducherry and Karaikal pincodes inside that range', type: 'textarea' },
    ],
  },
  {
    title: 'Email',
    note: 'Emails also show the legal name, address and GSTIN from Invoice details, and the support contact once you have saved your own.',
    fields: [{ key: 'emailLogoUrl', label: 'Logo image URL', hint: 'A public https link to the logo' }],
  },
  {
    title: 'App versions and maintenance',
    note: 'Below the minimum version the app shows a blocking Update screen; below the latest, a dismissible banner.',
    fields: [
      { key: 'iosMinVersion', label: 'iOS minimum version', hint: 'e.g. 1.2.0' },
      { key: 'iosLatestVersion', label: 'iOS latest version' },
      { key: 'iosStoreUrl', label: 'App Store URL' },
      { key: 'androidMinVersion', label: 'Android minimum version' },
      { key: 'androidLatestVersion', label: 'Android latest version' },
      { key: 'androidStoreUrl', label: 'Play Store URL' },
      { key: 'maintenanceMode', label: 'Maintenance mode (blocks the app)', type: 'checkbox' },
      { key: 'maintenanceMessage', label: 'Maintenance message', type: 'textarea' },
    ],
  },
  {
    title: 'Invoice details',
    note: 'With no GSTIN the app issues plain receipts. Fill in GSTIN, legal name, address and state to switch to GST tax invoices. Prices are treated as GST-inclusive.',
    fields: [
      { key: 'gstin', label: 'GSTIN', hint: '15 characters, e.g. 29ABCDE1234F1Z5' },
      { key: 'legalName', label: 'Legal name' },
      { key: 'businessAddress', label: 'Registered address', type: 'textarea' },
      { key: 'businessState', label: 'State', hint: 'e.g. Tamil Nadu (decides CGST+SGST vs IGST)' },
      { key: 'gstRatePercent', label: 'GST rate (%)', type: 'number', hint: 'Included in your prices' },
    ],
  },
];

function SettingsForm() {
  const query = useAdminSettings();
  const save = useSaveSettings();
  const [values, setValues] = useState<Record<string, string>>({});
  const [faq, setFaq] = useState<Array<{ q: string; a: string }>>([]);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!query.data) return;
    setValues(query.data.settings);
    try {
      const parsed = JSON.parse(query.data.settings.faq || '[]') as Array<{ q: string; a: string }>;
      setFaq(Array.isArray(parsed) ? parsed : []);
    } catch {
      setFaq([]);
    }
  }, [query.data]);

  async function handleSave() {
    setMessage('');
    try {
      const { faq: _faq, ...rest } = values;
      await save.mutateAsync({ ...rest, faq: faq.filter((item) => item.q.trim() && item.a.trim()) });
      setMessage('Saved.');
    } catch (error) {
      setMessage(getErrorMessage(error));
    }
  }

  return (
    <QueryState isLoading={query.isPending && !query.data} isError={query.isError} error={query.error}>
      {SECTIONS.map((section) => (
        <div className="card section-card" key={section.title} style={{ marginBottom: 16, padding: 16 }}>
          <h3>{section.title}</h3>
          {section.note && <p className="muted">{section.note}</p>}
          {section.fields.map((field) => (
            <div className="form-field" key={field.key}>
              <label htmlFor={`s-${field.key}`}>{field.label}</label>
              {field.type === 'checkbox' ? (
                <input
                  id={`s-${field.key}`}
                  type="checkbox"
                  checked={values[field.key] === 'true'}
                  onChange={(e) => setValues((v) => ({ ...v, [field.key]: String(e.target.checked) }))}
                />
              ) : field.type === 'textarea' ? (
                <textarea
                  id={`s-${field.key}`}
                  rows={3}
                  value={values[field.key] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [field.key]: e.target.value }))}
                />
              ) : (
                <input
                  id={`s-${field.key}`}
                  type={field.type === 'number' ? 'number' : 'text'}
                  min={field.type === 'number' ? 0 : undefined}
                  value={values[field.key] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [field.key]: e.target.value }))}
                />
              )}
              {field.hint && <small className="muted">{field.hint}</small>}
            </div>
          ))}
        </div>
      ))}

      <div className="card section-card" style={{ marginBottom: 16, padding: 16 }}>
        <h3>FAQ</h3>
        <p className="muted">Shown on the Help screen. Leave empty to use the starter questions.</p>
        {faq.map((item, index) => (
          <div key={index} style={{ marginBottom: 12 }}>
            <input
              aria-label={`Question ${index + 1}`}
              placeholder="Question"
              value={item.q}
              onChange={(e) => setFaq((list) => list.map((x, i) => (i === index ? { ...x, q: e.target.value } : x)))}
            />
            <textarea
              aria-label={`Answer ${index + 1}`}
              placeholder="Answer"
              rows={2}
              value={item.a}
              onChange={(e) => setFaq((list) => list.map((x, i) => (i === index ? { ...x, a: e.target.value } : x)))}
            />
            <button type="button" className="btn btn-secondary" onClick={() => setFaq((list) => list.filter((_, i) => i !== index))}>
              Remove
            </button>
          </div>
        ))}
        <button type="button" className="btn btn-secondary" onClick={() => setFaq((list) => [...list, { q: '', a: '' }])}>
          Add question
        </button>
      </div>

      <button type="button" className="btn btn-primary" disabled={save.isPending} onClick={handleSave}>
        {save.isPending ? 'Saving…' : 'Save settings'}
      </button>
      {message && <span style={{ marginLeft: 12 }}>{message}</span>}
    </QueryState>
  );
}

function PageEditor({ page }: { page: ContentPageView }) {
  const save = useSavePage();
  const [title, setTitle] = useState(page.title);
  const [body, setBody] = useState(page.body);
  const [message, setMessage] = useState('');

  async function handleSave() {
    setMessage('');
    try {
      await save.mutateAsync({ slug: page.slug, title, body });
      setMessage('Saved.');
    } catch (error) {
      setMessage(getErrorMessage(error));
    }
  }

  return (
    <div className="card section-card" style={{ marginBottom: 16, padding: 16 }}>
      <h3>
        {page.title} <small className="muted">/legal/{page.slug}</small>
      </h3>
      {page.isDraftDefault && <p style={{ color: '#b45309' }}>Draft text, review before launch. It has not been saved by you yet.</p>}
      <div className="form-field">
        <label htmlFor={`t-${page.slug}`}>Title</label>
        <input id={`t-${page.slug}`} value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="form-field">
        <label htmlFor={`b-${page.slug}`}>Text (markdown: ## heading, - list, **bold**)</label>
        <textarea id={`b-${page.slug}`} rows={14} value={body} onChange={(e) => setBody(e.target.value)} />
      </div>
      <button type="button" className="btn btn-primary" disabled={save.isPending} onClick={handleSave}>
        {save.isPending ? 'Saving…' : 'Save page'}
      </button>
      {message && <span style={{ marginLeft: 12 }}>{message}</span>}
    </div>
  );
}

export function ContentSettingsPage() {
  const pages = useAdminPages();
  return (
    <>
      <div className="topbar">
        <div>
          <h2>Content &amp; Settings</h2>
          <p className="muted">Support details, fees, app versions, invoice details, FAQ and the public policy pages.</p>
        </div>
      </div>
      <SettingsForm />
      <h2 style={{ marginTop: 32 }}>Policy pages</h2>
      <p className="muted">
        These are public web pages at /legal/&lt;name&gt; (used as the privacy and policy URLs in the app stores) and are shown in the app. Review the starter
        text before launch.
      </p>
      <QueryState isLoading={pages.isPending && !pages.data} isError={pages.isError} error={pages.error}>
        {pages.data?.map((page) => (
          <PageEditor key={`${page.slug}-${page.updatedAt}`} page={page} />
        ))}
      </QueryState>
    </>
  );
}
