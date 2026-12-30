import type { NavigatorScreenParams } from '@react-navigation/native';
import type { AccountStackParamList } from '@/navigation/types';

type Screen = Exclude<keyof AccountStackParamList, 'AccountHome'>;

/**
 * Params for opening an Account screen from another tab. The Account stack is rebuilt as the Account
 * page plus that screen, so Back always leads to the Account page and nothing opened earlier stays behind.
 */
export function accountScreenParams<S extends Screen>(
  screen: S,
  params?: AccountStackParamList[S]
): NavigatorScreenParams<AccountStackParamList> {
  return { state: { routes: [{ name: 'AccountHome' }, { name: screen, params }] } };
}
