'use client';

import type { AnswerCompany, CheckResult, CheckState } from '@hiring/contract';
import { useEffect, useRef, useState } from 'react';
import { ApiError, client } from './client';
import { HEADINGS, SENTENCES, problemMessage, progressText } from './copy';
import { CheckingScreen, CompanyScreen, LinkScreen, PasteScreen, ResultScreen } from './screens';
import styles from './page.module.css';

type View =
  | { name: 'paste'; problem: string | null }
  | { name: 'checking'; state: CheckState | null }
  | { name: 'company'; named: boolean }
  | { name: 'link' }
  | { name: 'result'; result: CheckResult };

interface Run {
  id: string | null;
  stop: () => void;
}

export default function Page() {
  const [view, setView] = useState<View>({ name: 'paste', problem: null });
  const [text, setText] = useState('');
  // The check in progress. Replacing it makes late replies from the old one harmless.
  const run = useRef<Run | null>(null);

  useEffect(
    () => () => {
      run.current?.stop();
      run.current = null;
    },
    [],
  );

  function newRun(id: string | null): Run {
    run.current?.stop();
    const next = { id, stop: () => {} };
    run.current = next;
    setView({ name: 'checking', state: null });
    return next;
  }

  function fail(current: Run, input: string, error?: unknown) {
    if (run.current !== current) return;
    current.stop();
    run.current = null;
    setText(input);
    const status = error instanceof ApiError ? error.status : undefined;
    setView({ name: 'paste', problem: problemMessage(status) });
  }

  function follow(current: Run, id: string, input: string) {
    current.stop = client.follow(
      id,
      (state) => {
        if (run.current !== current) return;
        if (state.status === 'needs_company') {
          setView({ name: 'company', named: state.company !== null });
        } else if (state.status === 'needs_text') {
          setView({ name: 'link' });
        } else if (state.status === 'done' && state.result) {
          setView({ name: 'result', result: state.result });
        } else if (state.status === 'done' || state.status === 'failed') {
          fail(current, input);
        } else {
          setView({ name: 'checking', state });
        }
      },
      () => fail(current, input),
    );
  }

  async function check(input: string) {
    const current = newRun(null);
    setText(input);
    try {
      const id = await client.create(input);
      if (run.current !== current) {
        await client.cancel(id).catch(() => {});
        return;
      }
      current.id = id;
      follow(current, id, input);
    } catch (error) {
      fail(current, input, error);
    }
  }

  async function answer(body: AnswerCompany) {
    const id = run.current?.id;
    if (!id) return;
    const current = newRun(id);
    try {
      await client.answer(id, body);
      if (run.current === current) follow(current, id, text);
    } catch (error) {
      fail(current, text, error);
    }
  }

  function cancel() {
    const id = run.current?.id;
    run.current?.stop();
    run.current = null;
    if (id) void client.cancel(id).catch(() => {});
    setView({ name: 'paste', problem: null });
  }

  function reset() {
    run.current = null;
    setText('');
    setView({ name: 'paste', problem: null });
  }

  let announcement = '';
  if (view.name === 'checking') announcement = progressText(view.state);
  if (view.name === 'result') {
    announcement = `${HEADINGS[view.result.verdict]}. ${SENTENCES[view.result.reason]}`;
  }

  return (
    <main className={view.name === 'result' ? styles.page : `${styles.page} ${styles.centred}`}>
      {view.name === 'paste' && (
        <PasteScreen text={text} problem={view.problem} onText={setText} onCheck={check} />
      )}
      {view.name === 'checking' && (
        <CheckingScreen progress={progressText(view.state)} onCancel={cancel} />
      )}
      {view.name === 'company' && <CompanyScreen named={view.named} onAnswer={answer} />}
      {view.name === 'link' && <LinkScreen onCheck={check} />}
      {view.name === 'result' && <ResultScreen result={view.result} onReset={reset} />}
      <p className={styles.srOnly} role="status">
        {announcement}
      </p>
    </main>
  );
}
