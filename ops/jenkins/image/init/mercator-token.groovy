// Gives Mercator's job, and no other, the read-only token its pipeline uses to check out Orbis. Runs at every start,
// after the jobs have been written again from jobs.yaml.
import com.cloudbees.hudson.plugins.folder.properties.FolderCredentialsProvider.FolderCredentialsProperty
import com.cloudbees.plugins.credentials.CredentialsScope
import com.cloudbees.plugins.credentials.domains.Domain
import com.cloudbees.plugins.credentials.domains.DomainCredentials
import hudson.util.Secret
import jenkins.model.Jenkins
import org.jenkinsci.plugins.plaincredentials.impl.StringCredentialsImpl

def token = new File('/run/secrets/orbis-read-token')
def job = Jenkins.get().getItem('mercator')
if (job != null) {
    job.getProperties().removeAll(FolderCredentialsProperty)
    if (token.exists()) {
        def secret = new StringCredentialsImpl(CredentialsScope.GLOBAL, 'orbis-read-token', 'Read-only token on vitruvyan/orbis', Secret.fromString(token.text))
        job.addProperty(new FolderCredentialsProperty([new DomainCredentials(Domain.global(), [secret])] as DomainCredentials[]))
    }
    job.save()
}
