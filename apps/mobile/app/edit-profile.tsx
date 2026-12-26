import { authPost } from '@/lib/api';
import { useApp } from '@/lib/app';
import { ProfileForm } from '@/components/profile-form';
import { Screen, goBack, useTools } from '@/components/ui';

export default function EditProfile() {
  const { account, setAccount } = useApp();
  const { toast } = useTools();
  return (
    <Screen title="Edit profile">
      {account ? (
        <ProfileForm id={account.userId} start={account} button="Save" onSave={async (p) => {
          await authPost('/profile/update', { name: p.name, about: p.about, ...(p.photo !== account.photo ? { photo: p.photo ?? '' } : {}) });
          setAccount({ ...account, ...p });
          toast('Profile saved');
          goBack();
        }} />
      ) : null}
    </Screen>
  );
}
