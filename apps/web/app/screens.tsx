'use client';

import { createCheckSchema, type AnswerCompany, type CheckResult } from '@hiring/contract';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { HEADINGS, SENTENCES } from './copy';
import styles from './page.module.css';

function useFocusOnMount() {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}

function TextForm(props: {
  label: string;
  placeholder: string;
  text: string;
  onText: (text: string) => void;
  onCheck: (input: string) => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = createCheckSchema.safeParse({ input: props.text });
    if (parsed.success) props.onCheck(parsed.data.input);
    else box.current?.focus();
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      <label className={styles.label} htmlFor="input">
        {props.label}
      </label>
      <textarea
        ref={box}
        id="input"
        className={styles.textarea}
        placeholder={props.placeholder}
        value={props.text}
        onChange={(event) => props.onText(event.target.value)}
        required
        minLength={10}
        maxLength={20_000}
      />
      <button className={styles.button} type="submit">
        Check
      </button>
    </form>
  );
}

export function PasteScreen(props: {
  text: string;
  problem: string | null;
  onText: (text: string) => void;
  onCheck: (input: string) => void;
}) {
  return (
    <>
      <h1 className={styles.heading}>Check a job</h1>
      <TextForm
        label="Paste a link or message"
        placeholder="Link to the job, or the text of the post"
        text={props.text}
        onText={props.onText}
        onCheck={props.onCheck}
      />
      {props.problem && (
        <p className={styles.problem} role="alert">
          {props.problem}
        </p>
      )}
    </>
  );
}

export function LinkScreen({ onCheck }: { onCheck: (input: string) => void }) {
  const [text, setText] = useState('');
  const heading = useFocusOnMount();
  return (
    <>
      <h1 className={styles.heading} ref={heading} tabIndex={-1}>
        That link won&apos;t open
      </h1>
      <TextForm
        label="Copy the text of the job post and paste it here"
        placeholder="Job post text"
        text={text}
        onText={setText}
        onCheck={onCheck}
      />
    </>
  );
}

export function CheckingScreen(props: { progress: string; onCancel: () => void }) {
  return (
    <>
      <h1 className={styles.heading}>Checking</h1>
      <p className={styles.progress}>{props.progress}</p>
      <div className={styles.bar} aria-hidden="true">
        <div className={styles.barFill} />
      </div>
      <button className={`${styles.link} ${styles.cancel}`} type="button" onClick={props.onCancel}>
        Cancel
      </button>
    </>
  );
}

export function CompanyScreen(props: {
  named: boolean;
  onAnswer: (body: AnswerCompany) => void;
}) {
  const [company, setCompany] = useState('');
  const heading = useFocusOnMount();

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = company.trim();
    if (value) props.onAnswer({ company: value });
  }

  return (
    <>
      <h1 className={styles.heading} ref={heading} tabIndex={-1}>
        Which company is this?
      </h1>
      <form className={styles.form} onSubmit={submit}>
        <label className={styles.label} htmlFor="company">
          {props.named ? "We couldn't find its website" : "The post doesn't name one"}
        </label>
        <input
          id="company"
          className={styles.input}
          placeholder="Company name or website"
          value={company}
          onChange={(event) => setCompany(event.target.value)}
          required
          maxLength={200}
        />
        <button className={styles.button} type="submit">
          Check
        </button>
      </form>
      <button
        className={`${styles.link} ${styles.skip}`}
        type="button"
        onClick={() => props.onAnswer({ skip: true })}
      >
        I don&apos;t know
      </button>
    </>
  );
}

export function ResultScreen({ result, onReset }: { result: CheckResult; onReset: () => void }) {
  const [open, setOpen] = useState(false);
  const { facts } = result;
  const job = [result.jobTitle, result.company].filter(Boolean).join(', ');
  const found =
    facts.jobOnCompanySite === null ? null : facts.jobOnCompanySite ? 'Found' : 'Not found';
  const rows: [string, string | number | null][] = [
    ['Job on company site', found],
    ['Founded', facts.founded],
    ['Employees', facts.employees],
    ['Head office', facts.headOffice],
    ['Website since', facts.websiteSince],
    ['Open jobs', facts.openJobs],
  ];

  return (
    <>
      <button className={styles.link} type="button" onClick={onReset}>
        Check another
      </button>
      <div className={styles.result}>
        {job && <p className={styles.job}>{job}</p>}
        <h1 className={`${styles.heading} ${styles[result.verdict]}`}>
          {HEADINGS[result.verdict]}
        </h1>
        <p className={styles.sentence}>{SENTENCES[result.reason]}</p>
        <button
          className={styles.button}
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Hide details' : 'Show details'}
        </button>
        {open && (
          <dl className={styles.facts}>
            {rows.map(([label, value]) => (
              <div className={styles.fact} key={label}>
                <dt>{label}</dt>
                <dd>{value ?? 'Unknown'}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </>
  );
}
