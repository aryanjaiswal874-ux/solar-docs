// Stages configuration - modify here to customize workflow
// Frontend loads this from /api/config
const STAGES = {
  docs:       { label: 'Documents',         help: { loan: 'Bank account, PAN, Aadhaar, electricity bill verification', cash: 'Aadhaar + electricity bill verification' } },
  portal:     { label: 'Portal Login',      help: 'Log in to PM Surya portal; enter meter, bill, bank details' },
  bankfile:   { label: 'Bank File',         help: 'Submit loan file to bank on behalf of solar company' },
  disb:       { label: 'Disbursement',      help: 'Bank disbursed 30% or full amount' },
  bankverify: { label: 'Bank Verification', help: 'Bank physical verification (customer home visit)' },
  subsidy:    { label: 'Subsidy',           help: 'Subsidy received' },
  site:       { label: 'Site Visit',        help: 'Site visit / survey' },
  material:   { label: 'Material Order',    help: 'Order materials for plant' },
  install:    { label: 'Installation',      help: 'Plant installation completed' },
  meter:      { label: 'CSPDCL Meter',      help: 'CSPDCL installed new meter' },
  close:      { label: 'Portal Close',      help: 'PM Surya portal closed — file complete' }
};

const FLOW = {
  loan: ['docs', 'portal', 'bankfile', 'disb', 'bankverify', 'subsidy', 'site', 'material', 'install', 'meter', 'close'],
  cash: ['docs', 'portal', 'site', 'material', 'install', 'meter', 'close']
};

const DELAY = ['Our Side', 'Bank', 'CSPDCL', 'Customer', 'Portal / Government'];
const STATUSES = ['pending', 'in_progress', 'done', 'stuck'];

module.exports = { STAGES, FLOW, DELAY, STATUSES };