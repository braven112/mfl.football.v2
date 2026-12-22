import React, { useState, useEffect, useCallback } from 'react';
import type { AskQuestionResponse, RulesQAWithFlags } from '../../../types/rules-qa';
import { filterByRelevance, wordOverlapScore } from '../../../utils/rules-qa-matching';
import { useLoadingState } from '../../../hooks/useLoadingState';
import { ThinkingDots, BrandedMoment } from '../loading/loading-react';
import QACard from './QACard';
import AskInput from './AskInput';

/** Tier-5 narration for the 10s+ Ask Roger wait (docs/claude/loading-standards.md). */
const ROGER_NARRATION = [
  'Flipping to the relevant bylaws…',
  'Cross-checking precedent…',
  'Roger reads every footnote. Every one.',
  'Drafting a ruling…',
];

interface TeamIcon {
  franchiseId: string;
  icon: string;
}

interface Props {
  /** Suggested questions, asked live with one tap. */
  starters: string[];
  isAuthenticated: boolean;
  isAdmin?: boolean;
  teamIcons?: TeamIcon[];
  apiEndpoint?: string;
}

export default function RulesChat({ starters, isAuthenticated, isAdmin, teamIcons, apiEndpoint = '/api/rules-qa' }: Props) {
  const [allQAs, setAllQAs] = useState<RulesQAWithFlags[]>([]);
  const [searchText, setSearchText] = useState('');
  const { isLoading, tier, start: startLoading, stop: stopLoading } = useLoadingState('content');
  const [error, setError] = useState<string | null>(null);
  const [newId, setNewId] = useState<string | null>(null);
  const [dynamicLoaded, setDynamicLoaded] = useState(false);

  const iconMap = React.useMemo(() => {
    const map: Record<string, string> = {};
    if (teamIcons) {
      for (const t of teamIcons) map[t.franchiseId] = t.icon;
    }
    return map;
  }, [teamIcons]);

  // Fetch dynamic Q&As from Redis on mount
  useEffect(() => {
    if (!isAuthenticated) return;
    fetch(apiEndpoint, { credentials: 'include' })
      .then(r => r.json())
      .then(data => {
        if (data.items && Array.isArray(data.items)) {
          setAllQAs(data.items);
          setDynamicLoaded(true);
        }
      })
      .catch(() => setDynamicLoaded(true));
  }, [isAuthenticated, apiEndpoint]);

  // Filter displayed Q&As based on search
  const displayedQAs = searchText.trim().length >= 3
    ? filterByRelevance(searchText, allQAs, 0.25)
    : allQAs;

  const unasked = starters.filter(question =>
    !allQAs.some(qa => !qa.outdated && wordOverlapScore(question, qa.question) >= 0.6));

  // Check if current search text closely matches an existing question
  const hasCloseMatch = searchText.trim().length >= 10 &&
    allQAs.some(qa => !qa.outdated && wordOverlapScore(searchText, qa.question) >= 0.6);

  const handleSubmit = useCallback(async (question: string) => {
    if (!isAuthenticated) {
      setError('You must be logged in to ask questions.');
      return;
    }

    startLoading();
    setError(null);

    try {
      const res = await fetch(apiEndpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || 'Something went wrong');
        return;
      }

      if (data.wasDuplicate) {
        setSearchText('');
        setError(null);
        setNewId(data.qa.id);
        setTimeout(() => setNewId(null), 3000);
      } else {
        const { qa, replacedId } = data as AskQuestionResponse;
        setAllQAs(prev => [qa, ...prev.filter(old => old.id !== replacedId)]);
        setSearchText('');
        setNewId(data.qa.id);
        setTimeout(() => setNewId(null), 3000);
      }
    } catch {
      setError('Failed to submit question. Please try again.');
    } finally {
      stopLoading();
    }
  }, [isAuthenticated, apiEndpoint, startLoading, stopLoading]);

  /**
   * Report an answer as wrong, or withdraw that report.
   *
   * The server's response is authoritative for the new count — two owners can
   * flag the same answer at once, so optimistically incrementing locally would
   * show the wrong number until reload.
   */
  const handleFlag = useCallback(async (id: string, flagged: boolean, reason?: string) => {
    try {
      const res = await fetch(apiEndpoint, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, flagged, reason }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to report this answer');
        return;
      }
      setError(null);
      setAllQAs(prev => prev.map(qa => (qa.id === id ? { ...qa, flags: data.flags } : qa)));
    } catch {
      setError('Failed to report this answer. Please try again.');
    }
  }, [apiEndpoint]);

  /** Admin-only: clear every report on an answer once it has been dealt with. */
  const handleResolveFlags = useCallback(async (id: string) => {
    try {
      const res = await fetch(apiEndpoint, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, flagged: false, resolve: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to clear the reports');
        return;
      }
      setError(null);
      setAllQAs(prev => prev.map(qa => (qa.id === id ? { ...qa, flags: data.flags } : qa)));
    } catch {
      setError('Failed to clear the reports. Please try again.');
    }
  }, [apiEndpoint]);

  const handleDelete = useCallback(async (id: string) => {
    if (!confirm('Delete this Q&A? This cannot be undone.')) return;

    try {
      const res = await fetch(apiEndpoint, {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });

      if (res.ok) {
        setAllQAs(prev => prev.filter(qa => qa.id !== id));
      } else {
        const data = await res.json();
        setError(data.error || 'Failed to delete');
      }
    } catch {
      setError('Failed to delete question.');
    }
  }, [apiEndpoint]);

  return (
    <div className="rqa">
      {isAuthenticated ? (
        <AskInput
          onSubmit={handleSubmit}
          isLoading={isLoading}
          hasCloseMatch={hasCloseMatch}
          searchText={searchText}
          onSearchChange={setSearchText}
        />
      ) : (
        <div className="rqa-login-prompt">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
          </svg>
          <span>Sign in to ask Roger a question</span>
        </div>
      )}

      {error && (
        <div className="rqa-error" role="alert">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="12" cy="12" r="10"/><path d="M12 8v4m0 4h.01"/>
          </svg>
          {error}
        </div>
      )}

      {isAuthenticated && dynamicLoaded && unasked.length > 0 && searchText.trim().length < 3 && (
        <div className="rqa-starters">
          <p className="rqa-starters__label">Common questions</p>
          {unasked.map(question => (
            <button
              key={question}
              type="button"
              className="rqa-starters__question"
              disabled={isLoading}
              onClick={() => handleSubmit(question)}
            >
              {question}
            </button>
          ))}
        </div>
      )}

      <div className="rqa-list">
        {isLoading && tier !== 'none' && (
          <div className="rqa-empty">
            {tier === 'branded' ? (
              <BrandedMoment
                title="Roger is deep in the constitution"
                narration={ROGER_NARRATION}
              />
            ) : (
              <ThinkingDots label="Roger is checking the constitution" />
            )}
          </div>
        )}
        {displayedQAs.length === 0 && searchText.trim().length >= 3 ? (
          <div className="rqa-empty">
            No matching questions found. {isAuthenticated ? 'Ask a new one above!' : ''}
          </div>
        ) : (
          displayedQAs.map(qa => (
            <QACard
              key={qa.id}
              qa={qa}
              isNew={qa.id === newId}
              isAdmin={isAdmin}
              teamIcon={qa.askedBy ? iconMap[qa.askedBy.franchiseId] : undefined}
              onDelete={isAdmin ? handleDelete : undefined}
              onAskAgain={isAuthenticated && !isLoading ? handleSubmit : undefined}
              onFlag={isAuthenticated ? handleFlag : undefined}
              onResolveFlags={isAdmin ? handleResolveFlags : undefined}
            />
          ))
        )}
      </div>

      {displayedQAs.length > 0 && (
        <div className="rqa-count">
          {displayedQAs.length} question{displayedQAs.length !== 1 ? 's' : ''}
          {searchText.trim().length >= 3 ? ` matching "${searchText.trim()}"` : ''}
        </div>
      )}
    </div>
  );
}
