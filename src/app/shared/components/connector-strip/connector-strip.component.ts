import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { ChargePointConnector } from '../../../core/models/chargepoint.model';
import { SimpleTranslationService } from '../../../core/services/simple-translation.service';
import { SortByConnectorIdPipe } from '../../pipes';
import { ConnectorUtils } from '../../utils/connector.utils';

/**
 * ConnectorStripComponent lists a station's connectors as plain text with a
 * status dot. It is information, never a control: no chips, no hover.
 */
@Component({
  selector: 'app-connector-strip',
  imports: [SortByConnectorIdPipe],
  template: `
    <ul class="strip">
      @for (connector of connectors() | sortByConnectorId; track connector.connector_id) {
        <li class="item" [class.free]="isFree(connector.status)">
          <span class="number">{{ connector.connector_id_name || connector.connector_id }}</span>
          <span class="spec">{{ connector.type }}, {{ connector.power }} kW</span>
          <span [class]="'status status-' + category(connector.status)">
            {{ translationService.getReactive('common.connectorStatus.' + category(connector.status)) }}
          </span>
        </li>
      }
    </ul>
  `,
  styles: `
    .strip {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: var(--energy-space-xs);
    }

    .item {
      display: grid;
      grid-template-columns: 1.5rem 1fr auto;
      align-items: center;
      gap: var(--energy-space-sm);
      font-size: var(--font-size-sm);
      color: var(--energy-text-secondary);
    }

    .number {
      font-family: var(--font-family-display), sans-serif;
      font-weight: 600;
      color: var(--energy-text-muted);
      text-align: center;
    }

    .free .number,
    .free .spec {
      color: var(--energy-text-primary);
    }

    .status {
      display: inline-flex;
      align-items: center;
      gap: var(--energy-space-xs);
      white-space: nowrap;

      &::before {
        content: '';
        width: 7px;
        height: 7px;
        border-radius: var(--energy-radius-full);
        background: currentColor;
      }
    }

    .status-available {
      color: var(--energy-success-dark);
    }

    .status-charging,
    .status-occupied {
      color: var(--energy-warning-dark);
    }

    .status-faulted {
      color: var(--energy-error-dark);
    }

    .status-unknown {
      color: var(--energy-text-muted);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConnectorStripComponent {
  protected readonly translationService = inject(SimpleTranslationService);

  readonly connectors = input.required<ChargePointConnector[]>();

  protected category(status: string): string {
    return ConnectorUtils.getStatusCategory(status);
  }

  protected isFree(status: string): boolean {
    return ConnectorUtils.isAvailable(status);
  }
}
