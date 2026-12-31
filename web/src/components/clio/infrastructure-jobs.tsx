import { jobKey, type JobSnapshot } from '@/lib/job-snapshot';
import { JobCard } from './job-card';

/** Jobs as the shared node card, one per job. */
export function InfrastructureJobCards({ jobs }: { jobs: JobSnapshot[] }) {
  return (
    <ul className="grid min-w-0 gap-2">
      {jobs.map((job) => (
        <li
          className="min-w-0 rounded-lg border border-border/70 bg-card/40 px-3 py-2.5"
          key={jobKey(job)}
        >
          <JobCard job={job} />
        </li>
      ))}
    </ul>
  );
}
