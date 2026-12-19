export interface StartRefusal {
  key: string;
  paymentAction: boolean;
}

// Texts are evsys-back's start refusals, matched exactly: impl/core/start_errors.go
// (startRefusals, startRefusalGeneric) and the "timeout" info of
// internal/api/websocket/listener.go. A changed text there falls back to errorOccurred.
const START_REFUSALS = new Map<string, StartRefusal>(
  Object.entries({
    'No usable payment card. Add a new card or contact support.': {
      key: 'transactionStart.reasons.noCard',
      paymentAction: true,
    },
    'The selected card failed on a previous payment. Choose another card.': {
      key: 'transactionStart.reasons.cardFailed',
      paymentAction: true,
    },
    'The selected card expires within a month. Add a new card.': {
      key: 'transactionStart.reasons.cardExpiring',
      paymentAction: true,
    },
    'The selected card was not found. Choose another card.': {
      key: 'transactionStart.reasons.cardNotFound',
      paymentAction: false,
    },
    'Your previous session could not be paid. Update your payment method.': {
      key: 'transactionStart.reasons.unpaidSession',
      paymentAction: true,
    },
    'Payment for your previous session is still being processed. Try again in a minute.': {
      key: 'transactionStart.reasons.paymentPending',
      paymentAction: false,
    },
    'The charging station is unavailable or did not accept the command. Try again later.': {
      key: 'transactionStart.reasons.stationUnavailable',
      paymentAction: false,
    },
    'The session could not be started. Try again later or contact support.': {
      key: 'transactionStart.reasons.generic',
      paymentAction: false,
    },
    timeout: { key: 'transactionStart.reasons.stationDidNotStart', paymentAction: false },
  }),
);

const UNKNOWN_REFUSAL: StartRefusal = {
  key: 'transactionStart.errorOccurred',
  paymentAction: false,
};

export function startRefusal(info: string | undefined): StartRefusal {
  return (info && START_REFUSALS.get(info)) || UNKNOWN_REFUSAL;
}
