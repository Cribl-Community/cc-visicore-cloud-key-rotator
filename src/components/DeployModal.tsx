import { Button, Modal } from '@capra/core';
import { type DeployResult, type SavedFiles } from '../lib/destinations';
import { DeployBody } from './DeployBody';
import { useDeploy } from './useDeploy';

type Props = {
  /** Worker Groups with saved but undeployed keys, each with the files the keys were saved to. */
  savedFiles: SavedFiles;
  /** Called after each run with that run's results. */
  onSettled: (results: DeployResult[]) => void;
  onClose: () => void;
};

/** Commit & deploy as a dialog, for Worker Groups left undeployed by an earlier rotation. */
export function DeployModal({ savedFiles, onSettled, onClose }: Props) {
  const run = useDeploy(savedFiles, onSettled);
  const phase = run.phase.name;

  let footer: React.ReactNode = null;
  if (phase === 'confirm') {
    footer = (
      <Modal.FooterActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={run.startLabel === ''} onClick={run.start}>
          {run.startLabel || 'Commit & deploy'}
        </Button>
      </Modal.FooterActions>
    );
  } else if (phase === 'done') {
    footer = (
      <Modal.FooterActions>
        <Button onClick={onClose}>Close</Button>
        {run.failedGroupIds.length > 0 && (
          <Button variant="primary" onClick={run.retryFailed}>
            Retry failed
          </Button>
        )}
      </Modal.FooterActions>
    );
  }

  return (
    <Modal
      isOpen
      size="lg"
      title="Commit & deploy"
      isDismissible={phase !== 'running'}
      onIsOpenChange={(open) => {
        if (!open && phase !== 'running') onClose();
      }}
      footer={footer}
    >
      <div className="modal-stack">
        <DeployBody run={run} />
      </div>
    </Modal>
  );
}
