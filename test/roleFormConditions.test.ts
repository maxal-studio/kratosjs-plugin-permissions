import { describe, expect, it } from 'vitest';
import { AdminPermissionsResource } from '../src/AdminPermissionsResource';

/**
 * Gamnoid (5.0.0, E0): function conditions are compiled in the browser with `new Function`,
 * which an admin CSP without `'unsafe-eval'` refuses (the field then shows as if the condition
 * were absent). The role form uses core's declarative `when` conditions instead.
 */
describe('AdminPermissionsResource form', () => {
	it('shows the role as text in view and as a hidden input otherwise, without function source', () => {
		const components = (AdminPermissionsResource.form().toJSON() as any).components as any[];
		const [hiddenRole, viewRole] = components.filter(component => component.name === 'role');
		expect(hiddenRole.hiddenWhen).toEqual({ op: 'operation', value: 'view' });
		expect(viewRole.hiddenWhen).toEqual({ not: { op: 'operation', value: 'view' } });
		for (const component of components) {
			expect(component.hiddenFn).toBeUndefined();
			expect(component.disabledFn).toBeUndefined();
		}
	});
});
