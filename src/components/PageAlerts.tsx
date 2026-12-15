import { Alert } from '@capra/core';
import type { LoadResult } from '../lib/destinations';
import { listOf, plural } from '../lib/text';

type Props = {
  /** Set when the read failed. */
  errorMessage: string | undefined;
  failures: LoadResult['failures'];
  /** Worker Groups with keys this session saved but has not deployed. */
  undeployed: string[];
  onReload: () => void;
  onDeploy: (groupIds: string[]) => void;
};

/** What went wrong with the last read and what is left to deploy. Shown on every page that lists keys. */
export function PageAlerts({ errorMessage, failures, undeployed, onReload, onDeploy }: Props) {
  return (
    <>
      {errorMessage !== undefined && (
        <div className="span-12">
          <Alert appearance="danger" title="Couldn't load the keys" action={{ label: 'Try again', onClick: onReload }}>
            {errorMessage}
          </Alert>
        </div>
      )}

      {undeployed.length > 0 && (
        <div className="span-12">
          <Alert
            appearance="warning"
            title="New keys are saved but not deployed"
            action={{ label: 'Commit & deploy', onClick: () => onDeploy(undeployed) }}
          >
            Workers in {listOf(undeployed)} keep using the old keys until you commit and deploy.
          </Alert>
        </div>
      )}

      {failures.length > 0 && (
        <div className="span-12">
          <Alert appearance="warning" title={`Couldn't read ${plural(failures.length, 'Worker Group')}`}>
            {failures.map((failure) => `${failure.groupId}: ${failure.message}`).join(' · ')}
          </Alert>
        </div>
      )}
    </>
  );
}
