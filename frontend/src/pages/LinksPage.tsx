import LinksView from '../components/links/LinksView'
import PageHeader from '../components/PageHeader'

export default function LinksPage() {
  return (
    <div className="flex flex-1 flex-col">
      <PageHeader title="My links" backTo="/notes" backLabel="Spaces" />
      <LinksView />
    </div>
  )
}
