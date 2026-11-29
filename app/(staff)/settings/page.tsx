import { getRecentUploads } from '@/app/actions/import';
import SettingsView from './SettingsView';

export default async function SettingsPage() {
  const uploads = await getRecentUploads();
  return <SettingsView uploads={uploads} />;
}
