import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AddressesScreen } from '@/screens/AddressesScreen';
import { AddressFormScreen } from '@/screens/AddressFormScreen';
import { CartScreen } from '@/screens/CartScreen';
import { CheckoutScreen } from '@/screens/CheckoutScreen';
import { PaymentScreen } from '@/screens/PaymentScreen';
import type { CartStackParamList } from '@/navigation/types';

const Stack = createNativeStackNavigator<CartStackParamList>();

export function CartStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="CartHome" component={CartScreen} />
      <Stack.Screen name="Checkout" component={CheckoutScreen} />
      <Stack.Screen name="Addresses" component={AddressesScreen} />
      <Stack.Screen name="AddressForm" component={AddressFormScreen} />
      <Stack.Screen name="Payment" component={PaymentScreen} options={{ gestureEnabled: false }} />
    </Stack.Navigator>
  );
}
