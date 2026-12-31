import { createRoot } from 'react-dom/client';
import {
  viewAccessRequestedSchema,
  viewHostRequestedSchema,
  type ViewHostRequested,
} from '@clio/core/v3';
import '../../src/index.css';
import '../../src/lib/shortcuts/view-kit';
import access from '../../../packages/core/src/v3/fixtures/plugin-views/access-requested.json';
import hosts from '../../../packages/core/src/v3/fixtures/plugin-views/host-requested.json';
import { ForcedTheme } from '../../src/theme/forced-theme';
import { AccessAsk, HostAsk } from '../../src/components/clio/plugin-view/view-asks';

/**
 * The questions above a plugin's view, from the golden files clio-agent writes: a host, a
 * method, a sign-in, and a plugin nothing can confine. Every answer fails once it is given.
 */
const theme = new URLSearchParams(location.search).get('theme') === 'light' ? 'light' : 'dark';
const refuse = async () => {
  throw new Error('The service did not answer.');
};
const questions: ViewHostRequested[] = hosts.rows.map((row) => viewHostRequestedSchema.parse(row));

createRoot(document.getElementById('root')!).render(
  <ForcedTheme theme={theme}>
    <main className="mx-auto max-w-3xl border-x border-border bg-background">
      {access.rows.map((row) => (
        <AccessAsk
          key={row.opening}
          onAnswer={refuse}
          question={viewAccessRequestedSchema.parse(row)}
        />
      ))}
      {questions.map((question) => (
        <HostAsk
          key={`${question.host} ${question.method}`}
          onAnswer={refuse}
          question={question}
        />
      ))}
    </main>
  </ForcedTheme>,
);
document.documentElement.dataset.reviewReady = 'true';
